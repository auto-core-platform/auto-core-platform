import { UnprocessableEntityException } from '@nestjs/common';
import { InvoiceLineKind, LegalEntityCountry, Prisma } from '@prisma/client';
import {
  ALTTEIL_TAX_RATE_DE,
  BATTERY_DEPOSIT_DESCRIPTION,
  BATTERY_DEPOSIT_NET_DE,
  CORE_CHARGE_DESCRIPTION,
  withAltteilVatLines,
  type AltteilContext,
  type AltteilVatLine,
} from '../../invoices/core-lines.js';
import { orderPayerRecordOf } from '../../invoices/payer/order-payer.js';
import { DOCUMENT_LINE_ORDER } from './document-line-order.js';
import { resolveInvoiceTaxCountry } from './invoice-tax-country.js';

/**
 * AUT-4908: core charge and battery deposit lines of a sales order, with the rules, texts and amounts of the
 * workshop order (invoices/core-lines.ts). The part line holds the inputs; the linked lines are derived from them
 * after every change of the order. A linked line has no article, so it is never picked, reserved, ordered or
 * discounted.
 */

export const SALES_BATTERY_ANSWER_MISSING_CODE = 'SALES_BATTERY_ANSWER_MISSING';

type Decimal = Prisma.Decimal;

export interface SalesCorePart {
  id: string;
  quantity: Decimal;
  tax_rate: Decimal;
  line_kind: InvoiceLineKind | null;
  core_charge_unit_net: Decimal | null;
  core_charge_removed: boolean;
  deposit_unit_net: Decimal | null;
  returned_core_quantity: Decimal | null;
  catalog_item?: { is_starter_battery?: boolean | null } | null;
}

export interface DerivedCoreLine {
  kind: InvoiceLineKind;
  description: string;
  quantity: Decimal;
  unitPrice: Decimal;
  taxRate: Decimal;
}

function batteryDeposit(
  part: SalesCorePart,
  country: LegalEntityCountry,
): DerivedCoreLine | null {
  if (!part.catalog_item?.is_starter_battery) return null;
  const line = {
    kind: InvoiceLineKind.BATTERY_DEPOSIT,
    description: BATTERY_DEPOSIT_DESCRIPTION,
  };
  if (country === LegalEntityCountry.DE) {
    // BattDG § 19: one deposit per new battery without an old one back.
    const returned = part.returned_core_quantity;
    if (returned === null || returned.gte(part.quantity)) return null;
    return {
      ...line,
      quantity: part.quantity.sub(returned),
      unitPrice: BATTERY_DEPOSIT_NET_DE,
      taxRate: ALTTEIL_TAX_RATE_DE,
    };
  }
  // AT: voluntary, the amount is typed by hand.
  if (!part.deposit_unit_net?.gt(0)) return null;
  return {
    ...line,
    quantity: part.quantity,
    unitPrice: part.deposit_unit_net,
    taxRate: part.tax_rate,
  };
}

function coreCharge(
  part: SalesCorePart,
  country: LegalEntityCountry,
): DerivedCoreLine | null {
  if (
    part.line_kind !== InvoiceLineKind.PART_EXCHANGE ||
    part.core_charge_removed ||
    !part.core_charge_unit_net?.gt(0)
  ) {
    return null;
  }
  return {
    kind: InvoiceLineKind.CORE_CHARGE,
    description: CORE_CHARGE_DESCRIPTION[country],
    quantity: part.quantity,
    unitPrice: part.core_charge_unit_net,
    taxRate: part.tax_rate,
  };
}

/** The linked lines a part line has to have right now. */
export function derivedCoreLines(
  part: SalesCorePart,
  country: LegalEntityCountry,
): DerivedCoreLine[] {
  return [coreCharge(part, country), batteryDeposit(part, country)].filter(
    (line) => line !== null,
  );
}

/** DE: the first starter battery without an answer to "old battery back?"; such an order is not invoiced. */
export function assertBatteryAnswered(
  items: ReadonlyArray<
    Pick<SalesCorePart, 'returned_core_quantity' | 'catalog_item'> & {
      description: string;
    }
  >,
  country: LegalEntityCountry | null,
): void {
  if (country !== LegalEntityCountry.DE) return;
  const open = items.find(
    (item) =>
      item.catalog_item?.is_starter_battery &&
      item.returned_core_quantity === null,
  );
  if (!open) return;
  throw new UnprocessableEntityException({
    code: SALES_BATTERY_ANSWER_MISSING_CODE,
    message: `Answer "old battery back?" on the line ${open.description}.`,
    line: open.description,
  });
}

/** The same check for a stored order, for issuing a draft that already exists. */
export async function assertOrderBatteriesAnswered(
  tx: Prisma.TransactionClient,
  params: { tenantId: string; orderId: string; siteId: string | null },
): Promise<void> {
  const open = await tx.salesOrderItem.findMany({
    where: {
      tenant_id: params.tenantId,
      sales_order_id: params.orderId,
      returned_core_quantity: null,
      catalog_item: { is_starter_battery: true },
    },
    orderBy: [...DOCUMENT_LINE_ORDER],
    select: {
      description: true,
      returned_core_quantity: true,
      catalog_item: { select: { is_starter_battery: true } },
    },
  });
  if (!open?.length) return;
  assertBatteryAnswered(
    open,
    await resolveInvoiceTaxCountry(tx, params.tenantId, {
      site_id: params.siteId,
    }),
  );
}

/**
 * Marks newly added exchange parts and fixes their core charge per unit. Called for new lines and for lines that
 * got another article, never for other changes, so a removed charge stays removed.
 */
export async function proposeSalesCoreCharges(
  tx: Prisma.TransactionClient,
  tenantId: string,
  lineIds: readonly string[],
): Promise<void> {
  if (lineIds.length === 0) return;
  const lines = await tx.salesOrderItem.findMany({
    where: {
      tenant_id: tenantId,
      id: { in: [...lineIds] },
      linked_line_id: null,
      catalog_item: { is_exchange_part: true },
    },
    select: {
      id: true,
      catalog_item: {
        select: { is_exchange_part: true, core_charge_net: true },
      },
    },
  });
  for (const line of lines ?? []) {
    if (!line.catalog_item?.is_exchange_part) continue;
    await tx.salesOrderItem.updateMany({
      where: { id: line.id, tenant_id: tenantId },
      data: {
        line_kind: InvoiceLineKind.PART_EXCHANGE,
        core_charge_unit_net: line.catalog_item.core_charge_net,
      },
    });
  }
}

/** The core inputs of a line that got another article: none of them belongs to the new one. */
export const RESET_CORE_INPUTS = {
  line_kind: null,
  core_charge_unit_net: null,
  core_charge_removed: false,
  deposit_unit_net: null,
  returned_core_quantity: null,
} as const;

const SYNC_INCLUDE = {
  catalog_item: { select: { is_starter_battery: true } },
  sales_order: { select: { site_id: true } },
} as const;

type StoredItem = Prisma.SalesOrderItemGetPayload<{
  include: typeof SYNC_INCLUDE;
}>;

/** False for an ordinary order, which then costs one read and no write. */
function needsCoreSync(items: readonly StoredItem[]): boolean {
  return items.some(
    (item) =>
      item.linked_line_id != null ||
      item.line_kind === InvoiceLineKind.PART_EXCHANGE ||
      item.catalog_item?.is_starter_battery === true,
  );
}

function linkedValues(line: DerivedCoreLine) {
  return {
    description: line.description,
    quantity: line.quantity,
    unit_price: line.unitPrice,
    tax_rate: line.taxRate,
    total: line.quantity
      .mul(line.unitPrice)
      .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
  };
}

function isSameLinkedLine(
  stored: StoredItem,
  next: ReturnType<typeof linkedValues>,
  position: number,
): boolean {
  return (
    stored.position === position &&
    stored.description === next.description &&
    stored.quantity.equals(next.quantity) &&
    stored.unit_price.equals(next.unit_price) &&
    stored.tax_rate.equals(next.tax_rate)
  );
}

/** More old parts than new ones cannot come back; a lowered quantity lowers the answer with it. */
async function writePartLine(
  tx: Prisma.TransactionClient,
  tenantId: string,
  part: StoredItem,
  position: number,
): Promise<void> {
  const returned = part.returned_core_quantity;
  const clamp = returned?.gt(part.quantity) === true;
  if (!clamp && part.position === position) return;
  await tx.salesOrderItem.updateMany({
    where: { id: part.id, tenant_id: tenantId },
    data: {
      position,
      ...(clamp ? { returned_core_quantity: part.quantity } : {}),
    },
  });
}

/**
 * Creates, changes and deletes the linked lines of an order so they follow their parts, and keeps each one directly
 * behind its part. The caller holds the order row and writes the order total afterwards. True when the order has
 * core lines or inputs, so lines may have changed.
 */
export async function syncSalesCoreLines(
  tx: Prisma.TransactionClient,
  params: { tenantId: string; orderId: string },
): Promise<boolean> {
  const { tenantId, orderId } = params;
  const items = await tx.salesOrderItem.findMany({
    where: { tenant_id: tenantId, sales_order_id: orderId },
    orderBy: [...DOCUMENT_LINE_ORDER],
    include: SYNC_INCLUDE,
  });
  if (!items || !needsCoreSync(items)) return false;
  const country =
    (await resolveInvoiceTaxCountry(tx, tenantId, {
      site_id: items[0].sales_order.site_id,
    })) ?? LegalEntityCountry.AT;

  const stored = items.filter((item) => item.linked_line_id != null);
  const keptIds = new Set<string>();
  let position = 0;
  for (const part of items) {
    if (part.linked_line_id != null) continue;
    await writePartLine(tx, tenantId, part, position++);
    for (const line of derivedCoreLines(part, country)) {
      const values = linkedValues(line);
      const existing = stored.find(
        (item) =>
          item.linked_line_id === part.id && item.line_kind === line.kind,
      );
      const at = position++;
      if (!existing) {
        await tx.salesOrderItem.create({
          data: {
            ...values,
            tenant_id: tenantId,
            sales_order_id: orderId,
            line_kind: line.kind,
            linked_line_id: part.id,
            position: at,
          },
        });
        continue;
      }
      keptIds.add(existing.id);
      if (isSameLinkedLine(existing, values, at)) continue;
      await tx.salesOrderItem.updateMany({
        where: { id: existing.id, tenant_id: tenantId },
        data: { ...values, position: at },
      });
    }
  }
  const obsolete = stored.filter((item) => !keptIds.has(item.id));
  if (obsolete.length > 0) {
    await tx.salesOrderItem.deleteMany({
      where: {
        tenant_id: tenantId,
        id: { in: obsolete.map((item) => item.id) },
      },
    });
  }
  return true;
}

/** Who pays decides: no automatic Altteil VAT for a DE § 24 farmer. */
export function salesAltteilContext(
  order: Parameters<typeof orderPayerRecordOf>[0],
  country: LegalEntityCountry | null,
): AltteilContext {
  const payer = orderPayerRecordOf(order) as
    { vat_flat_rate_farmer?: boolean } | null | undefined;
  return {
    country: country ?? LegalEntityCountry.AT,
    flatRateFarmer: payer?.vat_flat_rate_farmer === true,
  };
}

type AltteilSource = {
  id: string;
  line_kind?: InvoiceLineKind | null;
  quantity: Decimal;
  unit_price: Decimal;
  tax_rate: Decimal;
  catalog_item?: object | null;
};

function listPrice(catalogItem: object | null | undefined) {
  const { retail_price } = (catalogItem ?? {}) as { retail_price?: Decimal };
  return retail_price ? { retail_price } : null;
}

/** DE: the ALTTEIL_VAT line of an exchange part, as the workshop invoice draft adds it. */
export function salesAltteilLine(
  item: AltteilSource,
  context: AltteilContext | undefined,
): AltteilVatLine | null {
  if (!context) return null;
  const [, vat] = withAltteilVatLines(
    [{ ...item, catalog_item: listPrice(item.catalog_item) }],
    context,
  );
  return (vat as AltteilVatLine | undefined) ?? null;
}

/** Country and payer behind the Altteil VAT of an order; undefined without an exchange part. */
export async function loadSalesAltteilContext(
  db: Parameters<typeof resolveInvoiceTaxCountry>[0],
  tenantId: string,
  order: Parameters<typeof orderPayerRecordOf>[0] & {
    site_id?: string | null;
    items: ReadonlyArray<{ line_kind?: InvoiceLineKind | null }>;
  },
): Promise<AltteilContext | undefined> {
  const exchange = order.items.some(
    (item) => item.line_kind === InvoiceLineKind.PART_EXCHANGE,
  );
  if (!exchange) return undefined;
  const country = await resolveInvoiceTaxCountry(db, tenantId, {
    site_id: order.site_id,
  });
  return salesAltteilContext(order, country);
}
