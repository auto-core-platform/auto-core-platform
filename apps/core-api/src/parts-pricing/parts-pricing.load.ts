import { CostBearer, Prisma, PriceSource } from '@prisma/client';
import { toIsoDate } from '../labor/labor-price-group-rate.helpers.js';
import { calendarDateInTimeZone } from '../sales/helpers/invoice-number.helpers.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { mostExactPayerRows } from '../invoices/payer/third-party-payer.js';
import {
  resolvePartsPrice,
  type PriceGroup,
  type PricedPart,
  type PriceRule,
  type ResolvedPartsPrice,
} from './resolve-parts-price.js';

/** Loads what `resolvePartsPrice` needs, once per document (never once per line). */

export type PricingDb = Pick<
  PrismaService | Prisma.TransactionClient,
  | 'catalogItem'
  | 'customer'
  | 'costBearerPayer'
  | 'partsPriceGroup'
  | 'partsPriceListItem'
  | 'site'
  | 'vehicle'
>;

export type PricingContext = {
  /** The deciding customer: the bill-to customer of the document, else the order customer. */
  customerId: string | null;
  siteId?: string | null;
  costBearer?: CostBearer | null;
  /** Decides the payer of warranty and internal lines (by the make of the vehicle). */
  vehicleId?: string | null;
};

const RULE_SELECT = {
  where: { is_active: true },
  orderBy: { sequence: 'asc' as const },
};

type StoredRule = Prisma.PartsPriceRuleGetPayload<object>;

export function toPriceRule(rule: StoredRule): PriceRule {
  return {
    id: rule.id,
    sequence: rule.sequence,
    name: rule.name,
    brandId: rule.brand_id,
    partsGroupId: rule.parts_group_id,
    revenueGroupId: rule.revenue_group_id,
    rangeBasis: rule.range_basis,
    rangeMin: rule.range_min,
    rangeMax: rule.range_max,
    validFrom: rule.valid_from ? toIsoDate(rule.valid_from) : null,
    validTo: rule.valid_to ? toIsoDate(rule.valid_to) : null,
    basis: rule.basis,
    priceListId: rule.price_list_id,
    markupPercent: rule.markup_percent,
    discountPercent: rule.discount_percent,
  };
}

/** The calendar day on which a line is priced, in the time zone of the site. */
export async function pricingDay(
  db: Pick<PricingDb, 'site'>,
  tenantId: string,
  siteId: string | null | undefined,
  now = new Date(),
): Promise<string> {
  const site = siteId
    ? await db.site.findFirst({
        where: { id: siteId, tenant_id: tenantId },
        select: { timezone: true },
      })
    : null;
  return calendarDateInTimeZone(now, site?.timezone);
}

/** Payer of a warranty or internal line, chosen like for the invoice; a missing payer is no error here. */
async function payerGroupId(
  db: PricingDb,
  tenantId: string,
  context: PricingContext,
): Promise<string | null> {
  const vehicle = context.vehicleId
    ? await db.vehicle.findFirst({
        where: { id: context.vehicleId, tenant_id: tenantId },
        select: { make_brand_id: true },
      })
    : null;
  const makeId = vehicle?.make_brand_id ?? null;
  const [rows, site] = await Promise.all([
    db.costBearerPayer.findMany({
      where: { tenant_id: tenantId, cost_bearer: context.costBearer! },
      select: {
        brand_id: true,
        legal_entity_id: true,
        parts_price_group_id: true,
      },
    }),
    context.siteId
      ? db.site.findFirst({
          where: { id: context.siteId, tenant_id: tenantId },
          select: { legal_entity_id: true },
        })
      : null,
  ]);
  const [payer] = mostExactPayerRows(
    rows,
    makeId,
    site?.legal_entity_id ?? null,
  );
  return payer?.parts_price_group_id ?? null;
}

type DecidingTerms = {
  groupId: string | null;
  discountPercent: Prisma.Decimal | null;
};

const NO_TERMS: DecidingTerms = { groupId: null, discountPercent: null };

/** The price group and fixed discount that decide: the customer's, or the payer's group for warranty and internal. */
async function decidingTerms(
  db: PricingDb,
  tenantId: string,
  context: PricingContext,
): Promise<DecidingTerms> {
  const bearer = context.costBearer;
  if (bearer === CostBearer.GOODWILL) return NO_TERMS;
  if (bearer === CostBearer.WARRANTY || bearer === CostBearer.INTERNAL) {
    const groupId = await payerGroupId(db, tenantId, context);
    return { groupId, discountPercent: null };
  }
  if (!context.customerId) return NO_TERMS;
  const customer = await db.customer.findFirst({
    where: { id: context.customerId, tenant_id: tenantId },
    select: { parts_price_group_id: true, parts_discount_percent: true },
  });
  return {
    groupId: customer?.parts_price_group_id ?? null,
    discountPercent: customer?.parts_discount_percent ?? null,
  };
}

export async function loadPriceGroup(
  db: Pick<PricingDb, 'partsPriceGroup'>,
  tenantId: string,
  groupId: string | null,
): Promise<PriceGroup | null> {
  if (!groupId) return null;
  const group = await db.partsPriceGroup.findFirst({
    where: { id: groupId, tenant_id: tenantId, is_active: true },
    select: { code: true, rules: RULE_SELECT },
  });
  return group
    ? { code: group.code, rules: group.rules.map(toPriceRule) }
    : null;
}

/** The newest price of each list on the day, per part and list. */
async function listPricesByPart(
  db: Pick<PricingDb, 'partsPriceListItem'>,
  tenantId: string,
  partIds: string[],
  group: PriceGroup | null,
  day: string,
): Promise<Map<string, Map<string, Prisma.Decimal>>> {
  const listIds = [
    ...new Set((group?.rules ?? []).flatMap((r) => r.priceListId ?? [])),
  ];
  const byPart = new Map<string, Map<string, Prisma.Decimal>>();
  if (listIds.length === 0) return byPart;
  const rows = await db.partsPriceListItem.findMany({
    where: {
      tenant_id: tenantId,
      catalog_item_id: { in: partIds },
      price_list_id: { in: listIds },
      valid_from: { lte: new Date(`${day}T00:00:00.000Z`) },
    },
    orderBy: { valid_from: 'asc' },
    select: { catalog_item_id: true, price_list_id: true, price: true },
  });
  for (const row of rows) {
    const prices =
      byPart.get(row.catalog_item_id) ?? new Map<string, Prisma.Decimal>();
    prices.set(row.price_list_id, row.price);
    byPart.set(row.catalog_item_id, prices);
  }
  return byPart;
}

export async function loadParts(
  db: Pick<PricingDb, 'catalogItem' | 'partsPriceListItem'>,
  tenantId: string,
  partIds: string[],
  group: PriceGroup | null,
  day: string,
): Promise<Map<string, PricedPart>> {
  if (partIds.length === 0) return new Map();
  const [rows, listPrices] = await Promise.all([
    db.catalogItem.findMany({
      where: { id: { in: partIds }, tenant_id: tenantId },
      select: {
        id: true,
        brand_id: true,
        parts_group_id: true,
        revenue_group_id: true,
        cost_price: true,
        retail_price: true,
      },
    }),
    listPricesByPart(db, tenantId, partIds, group, day),
  ]);
  return new Map(
    rows.map((row) => [
      row.id,
      {
        brandId: row.brand_id,
        partsGroupId: row.parts_group_id,
        revenueGroupId: row.revenue_group_id,
        costPrice: row.cost_price,
        salesPrice: row.retail_price,
        listPrices: listPrices.get(row.id) ?? new Map(),
      },
    ]),
  );
}

/** Prices for the parts of one document and cost bearer; unknown part ids are left out. */
export async function priceParts(
  db: PricingDb,
  tenantId: string,
  context: PricingContext,
  partIds: string[],
): Promise<Map<string, ResolvedPartsPrice>> {
  const ids = [...new Set(partIds)];
  if (ids.length === 0) return new Map();
  const [day, { groupId, discountPercent }] = await Promise.all([
    pricingDay(db, tenantId, context.siteId),
    decidingTerms(db, tenantId, context),
  ]);
  const group = await loadPriceGroup(db, tenantId, groupId);
  const parts = await loadParts(db, tenantId, ids, group, day);
  return new Map(
    [...parts].map(([id, part]) => [
      id,
      resolvePartsPrice({
        part,
        group,
        day,
        costBearer: context.costBearer,
        customerDiscountPercent: discountPercent,
      }),
    ]),
  );
}

export type LinePriceFields = {
  price_source: PriceSource;
  price_group_code: string | null;
  price_rule_id: string | null;
  price_rule_name: string | null;
  priced_at: Date;
};

/** The reason a line keeps about its price. */
export function linePriceFields(
  price?: Pick<
    ResolvedPartsPrice,
    'source' | 'groupCode' | 'ruleId' | 'ruleName'
  >,
  now = new Date(),
): LinePriceFields {
  return {
    price_source: price?.source ?? 'MANUAL',
    price_group_code: price?.groupCode ?? null,
    price_rule_id: price?.ruleId ?? null,
    price_rule_name: price?.ruleName ?? null,
    priced_at: now,
  };
}

/** The line discount a resolved price carries: a percentage, or none. */
export function lineDiscountFields(
  price: Pick<ResolvedPartsPrice, 'discountPercent'> | undefined,
): {
  line_discount_type: 'PERCENTAGE' | null;
  line_discount_value: Prisma.Decimal | null;
} {
  return price && price.discountPercent.gt(0)
    ? {
        line_discount_type: 'PERCENTAGE',
        line_discount_value: price.discountPercent,
      }
    : { line_discount_type: null, line_discount_value: null };
}

/** The customer's "show parts discount" switch, for the document that copies it. */
export async function showPartsDiscount(
  db: Pick<PricingDb, 'customer'>,
  tenantId: string,
  customerId: string,
): Promise<boolean> {
  const customer = await db.customer.findFirst({
    where: { id: customerId, tenant_id: tenantId },
    select: { show_parts_discount: true },
  });
  return customer?.show_parts_discount ?? true;
}

/**
 * For previews of lines not created yet: the parts with their sales price replaced by the customer's net price.
 * The line itself is priced again when it is created.
 */
export async function withCustomerNetPrices<
  T extends { id: string; retail_price: Prisma.Decimal },
>(
  db: PricingDb,
  tenantId: string,
  context: PricingContext,
  parts: T[],
): Promise<T[]> {
  const prices = await priceParts(
    db,
    tenantId,
    context,
    parts.map((part) => part.id),
  );
  return parts.map((part) => {
    const price = prices.get(part.id);
    return price && price.source !== 'COMMON_PRICE'
      ? {
          ...part,
          retail_price: price.unitPrice
            .mul(new Prisma.Decimal(100).sub(price.discountPercent))
            .div(100)
            .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
        }
      : part;
  });
}
