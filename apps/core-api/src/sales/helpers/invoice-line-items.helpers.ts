import {
  linePriceFields,
  type LinePriceFields,
} from '../../parts-pricing/parts-pricing.load.js';
import {
  BadRequestException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  DiscountType,
  InvoiceLineKind,
  PriceSource,
  Prisma,
  type CatalogItem,
  type RevenueGroup,
} from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { computeStandardInvoiceTotals } from '../../invoices/invoice-snapshot-v2.js';
import {
  revenueGroupColumns,
  type RevenueGroupRef,
} from '../../finance/default-revenue-groups.helpers.js';
export const DEFAULT_INVOICE_DUE_DAYS = 14;

export type InvoiceLineInput = {
  /** AUT-4908: core line columns the server keeps across a draft save; never taken from the request. */
  core?: {
    id?: string;
    line_kind?: InvoiceLineKind | null;
    linked_line_id?: string | null;
    core_value_net?: Prisma.Decimal | null;
    sales_order_item_id?: string | null;
  };
  /** AUT-4908: id of the stored draft line this one continues, where the client knows it. */
  id?: string;
  catalogItemId?: string;
  workshopTaskLineItemId?: string;
  description: string;
  quantity: Prisma.Decimal | number | string;
  unitPrice: Prisma.Decimal | number | string;
  taxRate: Prisma.Decimal | number | string;
  lineDiscountType?: DiscountType | null;
  lineDiscountValue?: Prisma.Decimal | number | string | null;
  /** AUT-4354: set when the server priced this new line. */
  priceReason?: LinePriceFields;
  /** AUT-4354: the draft line this one continues, when already matched; `null` = a new line. */
  storedLine?: ExistingDraftItemDiscountSource | null;
};

export type ExistingDraftItemDiscountSource = {
  id?: string;
  quantity?: Prisma.Decimal;
  sales_order_item_id?: string | null;
  line_kind?: InvoiceLineKind | null;
  linked_line_id?: string | null;
  core_value_net?: Prisma.Decimal | null;
  unit_price?: Prisma.Decimal;
  tax_rate?: Prisma.Decimal;
  gross_unit_price?: Prisma.Decimal | null;
  workshop_task_line_item_id?: string | null;
  catalog_item_id?: string | null;
  description?: string | null;
  line_discount_type?: DiscountType | null;
  line_discount_value?: Prisma.Decimal | null;
  is_shop_supplies?: boolean;
  tax_reason?: string | null;
  price_source?: PriceSource | null;
  price_group_code?: string | null;
  price_rule_id?: string | null;
  price_rule_name?: string | null;
  priced_at?: Date | null;
  revenue_group_id?: number | null;
  revenue_group_name?: string | null;
};

export type BuildFormattedInvoiceItemsOptions = {
  existingItems?: ExistingDraftItemDiscountSource[];
  globalDiscountType?: DiscountType | null;
  globalDiscountValue?: Prisma.Decimal | null;
  globalDiscountTargetGross?: Prisma.Decimal | null;
  /**
   * AUT-2424: when the key is present, referenced workshop lines must belong
   * to this workshop order. `null` = the invoice has no order, so no workshop
   * line may be referenced.
   */
  workshopOrderId?: string | null;
  /** AUT-2595: default group for lines without a catalog group (finance settings, source "manual"). */
  defaultRevenueGroup?: RevenueGroupRef | null;
};

export const INVOICE_LINE_ORDER_MISMATCH_CODE = 'INVOICE_LINE_ORDER_MISMATCH';

export type FormattedInvoiceItem =
  Prisma.InvoiceItemUncheckedCreateWithoutInvoiceInput;

export type InvoiceLineTotals = {
  formattedItems: FormattedInvoiceItem[];
  totalNet: Prisma.Decimal;
  totalTax: Prisma.Decimal;
  totalGross: Prisma.Decimal;
};

type CatalogItemWithRevenueGroup = CatalogItem & {
  revenue_group: RevenueGroup | null;
};

export function buildInvoiceDueDate(
  fromDate = new Date(),
  dueDays = DEFAULT_INVOICE_DUE_DAYS,
): Date {
  const dueDate = new Date(fromDate);
  dueDate.setDate(dueDate.getDate() + dueDays);
  return dueDate;
}

export function assertInvoiceHasItems(items: InvoiceLineInput[]): void {
  if (!items || items.length === 0) {
    throw new BadRequestException('Invoice must have at least one item');
  }
}

async function assertWorkshopLineItemsBelongToOrder(
  prisma: Pick<PrismaService, 'workshopTaskLineItem'>,
  tenantId: string,
  workshopLineIds: string[],
  workshopOrderId: string | null,
): Promise<void> {
  if (workshopLineIds.length === 0) {
    return;
  }
  const ownLines =
    workshopOrderId === null
      ? []
      : await prisma.workshopTaskLineItem.findMany({
          where: {
            tenant_id: tenantId,
            id: { in: workshopLineIds },
            workshop_task: { workshop_order_id: workshopOrderId },
          },
          select: { id: true },
          orderBy: { id: 'asc' },
        });
  const ownIds = new Set(ownLines.map((line) => line.id));
  if (workshopLineIds.some((id) => !ownIds.has(id))) {
    throw new BadRequestException({
      code: INVOICE_LINE_ORDER_MISMATCH_CODE,
      message: 'An invoice line references a workshop line of another order.',
    });
  }
}

async function assertWorkshopLineItemsBelongToTenant(
  prisma: Pick<PrismaService, 'workshopTaskLineItem'>,
  tenantId: string,
  workshopLineIds: string[],
): Promise<void> {
  if (workshopLineIds.length === 0) {
    return;
  }

  const workshopLines = await prisma.workshopTaskLineItem.findMany({
    where: { tenant_id: tenantId, id: { in: workshopLineIds } },
    select: { id: true },
    orderBy: { id: 'asc' },
  });
  const foundIds = new Set(workshopLines.map((line) => line.id));

  for (const workshopLineId of workshopLineIds) {
    if (!foundIds.has(workshopLineId)) {
      throw new BadRequestException(
        `Workshop line item ${workshopLineId} not found or belongs to another tenant`,
      );
    }
  }
}

/** Takes the stored draft line that `item` continues out of the pool, so no line is matched twice. */
export function takeStoredLine(
  item: InvoiceLineInput,
  pool: ExistingDraftItemDiscountSource[],
): ExistingDraftItemDiscountSource | null {
  const index = findMatchingExistingItemIndex(item, pool);
  return index === -1 ? null : pool.splice(index, 1)[0];
}

/** AUT-4908: lines named by id take theirs first, so a line without one cannot take another's. */
export function takeStoredLines(
  items: readonly InvoiceLineInput[],
  pool: ExistingDraftItemDiscountSource[],
): Array<ExistingDraftItemDiscountSource | null> {
  const byId = items.map((item) => {
    const index = indexOfSentId(item, pool);
    return index === -1 ? null : pool.splice(index, 1)[0];
  });
  return items.map((item, index) => byId[index] ?? takeStoredLine(item, pool));
}

type DiscountPair = [
  DiscountType | null | undefined,
  Prisma.Decimal | number | string | null | undefined,
];

/** A missing type and a value of 0 both mean "no discount". */
function sameDiscount(first: DiscountPair, second: DiscountPair): boolean {
  const [a, b] = [first, second].map(([type, value]) => {
    const amount = new Prisma.Decimal(value ?? 0);
    return type && !amount.isZero() ? `${type}:${amount.toFixed(2)}` : '';
  });
  return a === b;
}

/** AUT-4354: a typed price or discount replaces what the price group set. */
function editedPrice(
  item: InvoiceLineInput,
  matched: ExistingDraftItemDiscountSource | null,
) {
  if (!matched?.price_source) return { manual: false, dropDiscount: false };
  const priceChanged =
    !!matched.unit_price && !matched.unit_price.equals(item.unitPrice);
  // AUT-3341: 10 % and 10 € are different discounts, so the type counts too.
  const discountChanged =
    item.lineDiscountType !== undefined &&
    !sameDiscount(
      [item.lineDiscountType, item.lineDiscountValue],
      [matched.line_discount_type, matched.line_discount_value],
    );
  return {
    manual: priceChanged || discountChanged,
    // The group's discount belongs to the group's price; a manual one stays.
    dropDiscount: priceChanged && matched.price_source !== PriceSource.MANUAL,
  };
}

function storedReason(
  item: InvoiceLineInput,
  matched: ExistingDraftItemDiscountSource | null,
  manual: boolean,
) {
  if (!matched?.price_source) return item.priceReason ?? {};
  if (manual) return linePriceFields();
  return {
    price_source: matched.price_source,
    price_group_code: matched.price_group_code ?? null,
    price_rule_id: matched.price_rule_id ?? null,
    price_rule_name: matched.price_rule_name ?? null,
    priced_at: matched.priced_at ?? null,
  };
}

function lineDiscount(
  item: InvoiceLineInput,
  matched: ExistingDraftItemDiscountSource | null,
) {
  // AUT-4354: a sent discount, also "none", is what the user saw.
  if (item.lineDiscountType !== undefined) {
    return sentDiscount(item);
  }
  return {
    lineDiscountType: matched?.line_discount_type ?? null,
    lineDiscountValue: matched?.line_discount_value ?? null,
  };
}

function sentDiscount(item: InvoiceLineInput) {
  const type = item.lineDiscountType ?? null;
  const value = new Prisma.Decimal(item.lineDiscountValue ?? 0);
  if (!type || value.isZero()) {
    return { lineDiscountType: null, lineDiscountValue: null };
  }
  const max =
    type === DiscountType.PERCENTAGE
      ? new Prisma.Decimal(100)
      : new Prisma.Decimal(item.quantity).mul(item.unitPrice);
  if (value.gt(max)) {
    throw new UnprocessableEntityException({
      code: 'INVOICE_DISCOUNT_INVALID',
      message: 'The line discount is larger than the line.',
    });
  }
  return { lineDiscountType: type, lineDiscountValue: value };
}

/** AUT-3341/AUT-4378: a deduction line is below zero by itself; it takes no discount. */
function assertNoDiscountOnDeduction(
  item: InvoiceLineInput,
  discount: ReturnType<typeof lineDiscount>,
) {
  if (
    discount.lineDiscountType &&
    !new Prisma.Decimal(discount.lineDiscountValue ?? 0).isZero() &&
    new Prisma.Decimal(item.quantity).mul(item.unitPrice).lt(0)
  ) {
    throw new UnprocessableEntityException({
      code: 'INVOICE_DISCOUNT_INVALID',
      message: 'A deduction line takes no discount.',
    });
  }
  return discount;
}

function consumeMatchingItem(
  item: InvoiceLineInput,
  pool: ExistingDraftItemDiscountSource[],
) {
  const matched =
    item.storedLine !== undefined
      ? item.storedLine
      : takeStoredLine(item, pool);
  const { manual, dropDiscount } = editedPrice(item, matched);
  return {
    matched,
    ...assertNoDiscountOnDeduction(
      item,
      lineDiscount(item, dropDiscount ? null : matched),
    ),
    isShopSupplies: matched?.is_shop_supplies === true,
    taxReason: matched?.tax_reason ?? null,
    grossUnitPrice: keptGrossUnitPrice(item, matched),
    reason: storedReason(item, matched, manual),
  };
}

/** AUT-3985: a price agreed incl. VAT stays while the line's net price and rate stay. */
function keptGrossUnitPrice(
  item: InvoiceLineInput,
  matched: ExistingDraftItemDiscountSource | null,
): Prisma.Decimal | null {
  const unchanged =
    matched?.unit_price?.equals(item.unitPrice) &&
    matched.tax_rate?.equals(item.taxRate);
  return unchanged ? (matched?.gross_unit_price ?? null) : null;
}

/** AUT-4908: the sent id wins while the line still names the same part. */
function indexOfSentId(
  item: InvoiceLineInput,
  pool: ExistingDraftItemDiscountSource[],
): number {
  if (!item.id) return -1;
  return pool.findIndex(
    (candidate) =>
      candidate.id === item.id &&
      (candidate.catalog_item_id ?? null) === (item.catalogItemId ?? null),
  );
}

function findMatchingExistingItemIndex(
  item: InvoiceLineInput,
  pool: ExistingDraftItemDiscountSource[],
): number {
  const byId = indexOfSentId(item, pool);
  if (byId !== -1) return byId;
  if (item.workshopTaskLineItemId) {
    return pool.findIndex(
      (candidate) =>
        candidate.workshop_task_line_item_id === item.workshopTaskLineItemId,
    );
  }
  if (item.catalogItemId) {
    const sameArticle = (candidate: ExistingDraftItemDiscountSource) =>
      candidate.catalog_item_id === item.catalogItemId;
    const samePrice = (candidate: ExistingDraftItemDiscountSource) =>
      !!candidate.unit_price?.equals(item.unitPrice);
    const sameText = (candidate: ExistingDraftItemDiscountSource) =>
      candidate.description === item.description;
    // AUT-4354: two lines of one article differ by their price.
    for (const tests of [[sameText, samePrice], [sameText], [samePrice]]) {
      const found = pool.findIndex(
        (candidate) =>
          sameArticle(candidate) && tests.every((test) => test(candidate)),
      );
      if (found !== -1) return found;
    }
    const catalogMatches = pool.reduce<number[]>((acc, candidate, idx) => {
      if (candidate.catalog_item_id === item.catalogItemId) acc.push(idx);
      return acc;
    }, []);
    return catalogMatches.length === 1 ? catalogMatches[0] : -1;
  }
  return pool.findIndex(
    (candidate) =>
      candidate.description === item.description &&
      !candidate.catalog_item_id &&
      !candidate.workshop_task_line_item_id,
  );
}

/**
 * AUT-4369: a line without a part keeps the revenue group it was booked with, so a labor line stays labor. Draft
 * lines have no ids: a renamed line is recognised by its place and price.
 */
function keptManualRevenueGroup(
  item: InvoiceLineInput,
  matched: ExistingDraftItemDiscountSource | null,
  samePlace: ExistingDraftItemDiscountSource | undefined,
): RevenueGroupRef | null {
  if (item.catalogItemId) return null;
  const renamed =
    samePlace &&
    !samePlace.catalog_item_id &&
    samePlace.unit_price?.equals(item.unitPrice)
      ? samePlace
      : null;
  const stored = matched ?? renamed;
  return stored?.revenue_group_id && stored.revenue_group_name
    ? { id: stored.revenue_group_id, name: stored.revenue_group_name }
    : null;
}

export async function buildFormattedInvoiceItems(
  prisma: Pick<PrismaService, 'catalogItem' | 'workshopTaskLineItem'>,
  tenantId: string,
  items: InvoiceLineInput[],
  options?: BuildFormattedInvoiceItemsOptions,
): Promise<InvoiceLineTotals> {
  assertInvoiceHasItems(items);

  const uniqueCatalogItemIds = [
    ...new Set(
      items
        .map((item) => item.catalogItemId)
        .filter(
          (catalogItemId): catalogItemId is string =>
            typeof catalogItemId === 'string',
        ),
    ),
  ];

  const catalogItemMap = new Map<string, CatalogItemWithRevenueGroup>();
  if (uniqueCatalogItemIds.length > 0) {
    const catalogItems = await prisma.catalogItem.findMany({
      where: { tenant_id: tenantId, id: { in: uniqueCatalogItemIds } },
      include: { revenue_group: true },
      orderBy: { id: 'asc' },
    });
    catalogItems.forEach((item) => catalogItemMap.set(item.id, item));
  }

  const uniqueWorkshopLineIds = [
    ...new Set(
      items
        .map((item) => item.workshopTaskLineItemId)
        .filter(
          (workshopLineId): workshopLineId is string =>
            typeof workshopLineId === 'string',
        ),
    ),
  ];

  await assertWorkshopLineItemsBelongToTenant(
    prisma,
    tenantId,
    uniqueWorkshopLineIds,
  );
  if (options?.workshopOrderId !== undefined) {
    await assertWorkshopLineItemsBelongToOrder(
      prisma,
      tenantId,
      uniqueWorkshopLineIds,
      options.workshopOrderId,
    );
  }

  const existingPool = [...(options?.existingItems ?? [])];
  const formattedItems: FormattedInvoiceItem[] = [];
  const billedLines = items.map((item, index) => {
    // An explicitly sent rate (order or editor) is kept; the revenue group only names the line (AUT-2376).
    const taxRate = new Prisma.Decimal(item.taxRate);
    let revenueGroup: RevenueGroupRef | null =
      options?.defaultRevenueGroup ?? null;

    if (item.catalogItemId) {
      const catalogItem = catalogItemMap.get(item.catalogItemId);
      if (!catalogItem) {
        throw new BadRequestException(
          `Catalog item ${item.catalogItemId} not found or belongs to another tenant`,
        );
      }
      if (catalogItem.revenue_group) {
        revenueGroup = catalogItem.revenue_group;
      }
    }

    const quantity = new Prisma.Decimal(item.quantity);
    const unitPrice = new Prisma.Decimal(item.unitPrice);
    const {
      lineDiscountType,
      lineDiscountValue,
      isShopSupplies,
      taxReason,
      grossUnitPrice,
      reason,
      matched,
    } = consumeMatchingItem(item, existingPool);
    revenueGroup =
      keptManualRevenueGroup(item, matched, options?.existingItems?.[index]) ??
      revenueGroup;

    formattedItems.push({
      tenant_id: tenantId,
      catalog_item_id: item.catalogItemId,
      workshop_task_line_item_id: item.workshopTaskLineItemId ?? null,
      description: item.description,
      quantity,
      unit_price: unitPrice,
      gross_unit_price: grossUnitPrice,
      tax_rate: taxRate,
      // AUT-4368: the reason stays while the line stays at 0 %.
      ...(taxReason && taxRate.isZero() ? { tax_reason: taxReason } : {}),
      line_discount_type: lineDiscountType,
      line_discount_value: lineDiscountValue,
      line_total: quantity.mul(unitPrice),
      ...reason,
      ...revenueGroupColumns(revenueGroup),
      is_shop_supplies: isShopSupplies,
      position: index,
      ...item.core,
    });

    return {
      id: `line-${index}`,
      quantity,
      unitPrice,
      grossUnitPrice,
      taxRate,
      lineDiscountType,
      lineDiscountValue,
      coreValueNet: item.core?.core_value_net,
    };
  });

  const { totalNet, totalTax, totalGross } = computeStandardInvoiceTotals(
    billedLines,
    options?.globalDiscountType ?? null,
    options?.globalDiscountValue ?? null,
    options?.globalDiscountTargetGross ?? null,
  );

  return {
    formattedItems,
    totalNet,
    totalTax,
    totalGross,
  };
}
