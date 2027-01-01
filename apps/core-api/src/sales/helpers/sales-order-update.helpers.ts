import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  DiscountType,
  LegalEntityCountry,
  Prisma,
  SalesOrderStatus,
} from '@prisma/client';
import { lineNetBeforeGlobalDiscount } from '../../invoices/invoice-snapshot-v2.js';
import { assertPersistedSiteId } from '../../site/document-retarget.helpers.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import {
  bindStatusUpdateMany,
  guardedStatusUpdate,
} from '../../common/utils/status-transition.js';
import type { CreateSalesOrderItemDto } from '../sales-order/dto/create-sales-order.dto.js';
import type { UpdateSalesOrderItemDto } from '../sales-order/dto/update-sales-order.dto.js';
import type { LinePriceFields } from '../../parts-pricing/parts-pricing.load.js';
import {
  assertCatalogItemsBelongToTenant,
  type TenantScopedPrisma,
} from './sales-tenant-validation.helpers.js';
import {
  orderAlreadyDelivered,
  SALES_ORDER_CANCELLED_CODE,
  SALES_ORDER_CANCELLED_MESSAGE,
  SALES_ORDER_CLOSED_STATUSES,
} from './sales-order-cancel.helpers.js';
import {
  proposeSalesCoreCharges,
  RESET_CORE_INPUTS,
  syncSalesCoreLines,
} from './sales-core-lines.js';
import { salesQuoteNotOpen } from './sales-quote.helpers.js';
import { assertSalesOrderVersionCurrent } from './sales-order-stale.helpers.js';

export const SALES_ORDER_NEXT_STATUS: Record<
  SalesOrderStatus,
  SalesOrderStatus[]
> = {
  // Left only through the quote endpoints (AUT-3370).
  [SalesOrderStatus.QUOTE]: [],
  [SalesOrderStatus.QUOTE_REJECTED]: [],
  [SalesOrderStatus.DRAFT]: [SalesOrderStatus.CONFIRMED],
  [SalesOrderStatus.CONFIRMED]: [SalesOrderStatus.IN_PROGRESS],
  [SalesOrderStatus.IN_PROGRESS]: [SalesOrderStatus.COMPLETED],
  [SalesOrderStatus.COMPLETED]: [SalesOrderStatus.INVOICED],
  // AUT-4530: reached only through the handover, left only through the collective invoice or a full return (AUT-4534).
  [SalesOrderStatus.DELIVERED]: [],
  [SalesOrderStatus.INVOICED]: [],
  // Reached only through the cancel endpoint, which needs a reason and returns the picks.
  [SalesOrderStatus.CANCELLED]: [],
};

export type SalesOrderItemCreateData = {
  id?: string;
  /** True when the server assigned the id (new line); false when the client sent it. */
  generatedId?: boolean;
  tenant_id: string;
  /** Null for a free line (no stock article). */
  catalog_item_id: string | null;
  is_labor: boolean;
  description: string;
  quantity: Prisma.Decimal;
  unit_price: Prisma.Decimal;
  tax_rate: Prisma.Decimal;
  line_discount_type: DiscountType | null;
  line_discount_value: Prisma.Decimal | null;
  /** Net of the line discount. */
  total: Prisma.Decimal;
  position?: number;
  /** AUT-4354: why the line got its price; absent = keep the stored reason. */
  reason?: LinePriceFields;
  /** AUT-4908: only the core inputs the request names; the others keep their stored value. */
  core?: SalesCoreInputs;
};

export type SalesCoreInputs = {
  returned_core_quantity?: Prisma.Decimal | null;
  core_charge_removed?: boolean;
  deposit_unit_net?: Prisma.Decimal | null;
};

const decimalOrNull = (value: number | null) =>
  value === null ? null : new Prisma.Decimal(value);

function coreInputs(item: CreateSalesOrderItemDto): SalesCoreInputs {
  return {
    ...(item.returned_core_quantity === undefined
      ? {}
      : {
          returned_core_quantity: decimalOrNull(item.returned_core_quantity),
        }),
    ...(item.core_charge_removed === undefined
      ? {}
      : { core_charge_removed: item.core_charge_removed === true }),
    ...(item.deposit_unit_net === undefined
      ? {}
      : { deposit_unit_net: decimalOrNull(item.deposit_unit_net) }),
  };
}

export function assertSalesOrderStatusTransition(
  currentStatus: SalesOrderStatus,
  nextStatus: SalesOrderStatus,
): void {
  const allowed = SALES_ORDER_NEXT_STATUS[currentStatus] ?? [];
  if (!allowed.includes(nextStatus)) {
    throw new BadRequestException(
      `Cannot transition sales order from ${currentStatus} to ${nextStatus}`,
    );
  }
}

export const SALES_ORDER_INVOICED_LOCKED_CODE = 'SALES_ORDER_INVOICED_LOCKED';

function invoicedLockedConflict(): ConflictException {
  return new ConflictException({
    code: SALES_ORDER_INVOICED_LOCKED_CODE,
    message:
      'An invoiced sales order cannot change items, customer or vehicle.',
  });
}

/** True when the update changes items, customer or vehicle (the parts an invoice freezes). */
export function touchesSalesOrderContent(
  order: {
    customer_id: string;
    vehicle_id: string | null;
    bill_to_customer_id?: string | null;
  },
  dto: {
    items?: unknown;
    customer_id?: string;
    vehicle_id?: string;
    billToCustomerId?: string | null;
  },
): boolean {
  return (
    (dto.billToCustomerId !== undefined &&
      dto.billToCustomerId !== (order.bill_to_customer_id ?? null)) ||
    dto.items !== undefined ||
    (dto.customer_id !== undefined && dto.customer_id !== order.customer_id) ||
    (dto.vehicle_id !== undefined && dto.vehicle_id !== order.vehicle_id)
  );
}

/** A new customer does not keep the old customer's vehicle unless the request names one. */
export function vehicleAfterUpdate(
  currentCustomerId: string,
  dto: { customer_id?: string; vehicle_id?: string | null },
): string | null | undefined {
  const customerChanges =
    !!dto.customer_id && dto.customer_id !== currentCustomerId;
  return customerChanges ? (dto.vehicle_id ?? null) : dto.vehicle_id;
}

function cancelledLockedConflict(): ConflictException {
  return new ConflictException({
    code: SALES_ORDER_CANCELLED_CODE,
    message: SALES_ORDER_CANCELLED_MESSAGE,
  });
}

/** AUT-4530: the delivery froze the lines, so a handed over order takes new notes only. */
export function assertDeliveredOrderUnchanged(
  order: Parameters<typeof touchesSalesOrderContent>[0] & {
    status: SalesOrderStatus;
    site_id: string | null;
  },
  dto: Parameters<typeof touchesSalesOrderContent>[1] & {
    siteId?: string;
    quote_valid_until?: string;
    status?: SalesOrderStatus;
  },
): void {
  if (order.status !== SalesOrderStatus.DELIVERED) return;
  if (
    touchesSalesOrderContent(order, dto) ||
    (dto.siteId !== undefined && dto.siteId !== order.site_id) ||
    !!dto.quote_valid_until ||
    (dto.status !== undefined && dto.status !== SalesOrderStatus.DELIVERED)
  ) {
    throw orderAlreadyDelivered();
  }
}

/** Once cancelled, invoiced or linked to an invoice, only notes may change: items, customer and vehicle are frozen. */
export function assertSalesOrderContentEditable(
  order: {
    status: SalesOrderStatus;
    customer_id: string;
    vehicle_id: string | null;
    bill_to_customer_id?: string | null;
    invoice?: { id: string } | null;
  },
  dto: {
    items?: unknown;
    customer_id?: string;
    vehicle_id?: string;
  },
): void {
  if (!touchesSalesOrderContent(order, dto)) return;
  if (order.status === SalesOrderStatus.CANCELLED) {
    throw cancelledLockedConflict();
  }
  if (order.status === SalesOrderStatus.QUOTE_REJECTED) {
    throw salesQuoteNotOpen();
  }
  if (order.status === SalesOrderStatus.INVOICED || !!order.invoice) {
    throw invoicedLockedConflict();
  }
}

/** VAT rates a sales order line may carry, per legal entity country. */
export const SALES_ORDER_ALLOWED_TAX_RATES_BY_COUNTRY: Record<
  LegalEntityCountry,
  readonly number[]
> = {
  [LegalEntityCountry.AT]: [20, 13, 10, 0],
  [LegalEntityCountry.DE]: [19, 7, 0],
};
const SALES_ORDER_DEFAULT_TAX_RATE_BY_COUNTRY: Record<
  LegalEntityCountry,
  number
> = { [LegalEntityCountry.AT]: 20, [LegalEntityCountry.DE]: 19 };
export const SALES_ORDER_TAX_RATE_NOT_ALLOWED =
  'SALES_ORDER_TAX_RATE_NOT_ALLOWED';

export type SalesOrderTaxPolicy = {
  allowedRates: readonly number[];
  defaultRate: number;
};

/** Tax policy of the legal entity that owns the order's site (tenant-scoped). */
export async function resolveSalesOrderTaxPolicy(
  prisma: Pick<PrismaService, 'site'>,
  tenantId: string,
  siteId: string | null | undefined,
): Promise<SalesOrderTaxPolicy> {
  const site = await prisma.site.findFirst({
    where: {
      id: assertPersistedSiteId(siteId, 'Sales order site is required'),
      tenant_id: tenantId,
    },
    select: { legal_entity: { select: { country_iso: true } } },
  });
  if (!site) {
    throw new NotFoundException('Sales order site not found');
  }
  const country = site.legal_entity.country_iso;
  return {
    allowedRates: SALES_ORDER_ALLOWED_TAX_RATES_BY_COUNTRY[country],
    defaultRate: SALES_ORDER_DEFAULT_TAX_RATE_BY_COUNTRY[country],
  };
}

/**
 * Missing rate keeps the line's stored rate, else the entity default; an explicit
 * 0 stays 0. A line's stored rate stays valid when resent unchanged, so orders
 * saved before the country list existed remain editable.
 */
export function resolveSalesOrderTaxRate(
  taxRate: number | null | undefined,
  policy: SalesOrderTaxPolicy,
  storedRate?: Prisma.Decimal,
): Prisma.Decimal {
  const rate = taxRate ?? storedRate?.toNumber() ?? policy.defaultRate;
  const isStoredRate = storedRate !== undefined && storedRate.equals(rate);
  if (!isStoredRate && !policy.allowedRates.includes(rate)) {
    throw new BadRequestException({
      code: SALES_ORDER_TAX_RATE_NOT_ALLOWED,
      message: `Tax rate ${rate} is not allowed for this legal entity`,
    });
  }
  return new Prisma.Decimal(rate);
}

function invalidLineDiscount(message: string): BadRequestException {
  return new BadRequestException({
    code: 'SALES_ORDER_LINE_DISCOUNT_INVALID',
    message,
  });
}

/** Both fields or neither; percent 0-100, flat amount not above the line value. */
export function resolveSalesOrderLineDiscount(
  item: Pick<
    CreateSalesOrderItemDto,
    'line_discount_type' | 'line_discount_value'
  >,
  lineGross: Prisma.Decimal,
): {
  line_discount_type: DiscountType | null;
  line_discount_value: Prisma.Decimal | null;
} {
  const type = item.line_discount_type ?? null;
  const rawValue = item.line_discount_value ?? null;
  if (type === null && rawValue === null) {
    return { line_discount_type: null, line_discount_value: null };
  }
  if (type === null || rawValue === null) {
    throw invalidLineDiscount('Line discount requires both type and value');
  }
  const value = new Prisma.Decimal(rawValue).toDecimalPlaces(
    2,
    Prisma.Decimal.ROUND_HALF_UP,
  );
  if (value.lte(0)) {
    throw invalidLineDiscount('Line discount must be greater than 0');
  }
  if (type === DiscountType.PERCENTAGE && value.gt(100)) {
    throw invalidLineDiscount('Line discount cannot exceed 100 percent');
  }
  if (type === DiscountType.FLAT_AMOUNT && value.gt(lineGross)) {
    throw invalidLineDiscount('Line discount cannot exceed the line value');
  }
  return { line_discount_type: type, line_discount_value: value };
}

export function formatSalesOrderItem(
  tenantId: string,
  item: CreateSalesOrderItemDto,
  taxPolicy: SalesOrderTaxPolicy,
  storedRate?: Prisma.Decimal,
): SalesOrderItemCreateData {
  const quantity = new Prisma.Decimal(item.quantity);
  const unitPrice = new Prisma.Decimal(item.unit_price);
  const discount = resolveSalesOrderLineDiscount(item, quantity.mul(unitPrice));
  const total = lineNetBeforeGlobalDiscount({
    quantity,
    unitPrice,
    lineDiscountType: discount.line_discount_type,
    lineDiscountValue: discount.line_discount_value,
  });
  return {
    tenant_id: tenantId,
    catalog_item_id: item.catalog_item_id ?? null,
    is_labor: !item.catalog_item_id && item.is_labor === true,
    description: item.description,
    quantity,
    unit_price: unitPrice,
    tax_rate: resolveSalesOrderTaxRate(item.tax_rate, taxPolicy, storedRate),
    ...discount,
    total,
    ...('reason' in item ? { reason: item.reason as LinePriceFields } : {}),
    core: coreInputs(item),
  };
}

export function sumSalesOrderItemTotals(
  items: SalesOrderItemCreateData[],
): Prisma.Decimal {
  return items.reduce(
    (sum, item) => sum.add(item.total),
    new Prisma.Decimal(0),
  );
}

export async function prepareReplacementItems(
  prisma: TenantScopedPrisma,
  tenantId: string,
  replacementItems: UpdateSalesOrderItemDto[],
  taxPolicy: SalesOrderTaxPolicy,
  storedRates: ReadonlyMap<string, Prisma.Decimal> = new Map(),
): Promise<{ items: SalesOrderItemCreateData[] }> {
  const catalogItemIds = replacementItems
    .map((item) => item.catalog_item_id)
    .filter((id): id is string => typeof id === 'string' && id.length > 0);

  assertNoDuplicateItemIds(replacementItems);
  await assertCatalogItemsBelongToTenant(prisma, catalogItemIds, tenantId);

  const items = replacementItems.map((item) => ({
    ...formatSalesOrderItem(
      tenantId,
      item,
      taxPolicy,
      item.id ? storedRates.get(item.id) : undefined,
    ),
    id: item.id ?? randomUUID(),
    generatedId: !item.id,
  }));

  return { items };
}

/** A line that is deleted or whose quantity drops, so AS-5c can release its picks. */
export type SalesOrderLineReduction = {
  id: string;
  previousQuantity: Prisma.Decimal;
  nextQuantity: Prisma.Decimal;
};

/** Releases the picks a lowered, swapped or deleted line no longer covers (AS-5c). */
export type SalesOrderLineReleaseCallback = (
  tx: Prisma.TransactionClient,
  reductions: SalesOrderLineReduction[],
) => Promise<void>;

export const noopSalesOrderLineRelease: SalesOrderLineReleaseCallback = () =>
  Promise.resolve();

function isSameArticleAndKind(
  stored: { catalog_item_id: string | null; is_labor: boolean },
  next: SalesOrderItemCreateData,
): boolean {
  return (
    stored.catalog_item_id === next.catalog_item_id &&
    stored.is_labor === next.is_labor
  );
}

function hasSameCoreInputs(
  stored: SalesCoreInputs,
  next: SalesCoreInputs = {},
): boolean {
  const keys = Object.keys(next) as Array<keyof SalesCoreInputs>;
  return keys.every(
    (key) => String(stored[key] ?? null) === String(next[key] ?? null),
  );
}

function isUnchangedLine(
  stored: {
    catalog_item_id: string | null;
    is_labor: boolean;
    description: string;
    quantity: Prisma.Decimal;
    unit_price: Prisma.Decimal;
    tax_rate: Prisma.Decimal;
    line_discount_type: DiscountType | null;
    line_discount_value: Prisma.Decimal | null;
    returned_core_quantity?: Prisma.Decimal | null;
    core_charge_removed?: boolean;
    deposit_unit_net?: Prisma.Decimal | null;
  },
  next: SalesOrderItemCreateData,
): boolean {
  return (
    isSameArticleAndKind(stored, next) &&
    hasSameCoreInputs(stored, next.core) &&
    stored.description === next.description &&
    stored.quantity.equals(next.quantity) &&
    stored.unit_price.equals(next.unit_price) &&
    stored.tax_rate.equals(next.tax_rate) &&
    stored.line_discount_type === next.line_discount_type &&
    (stored.line_discount_value === null
      ? next.line_discount_value === null
      : next.line_discount_value !== null &&
        stored.line_discount_value.equals(next.line_discount_value))
  );
}

export function assertNoDuplicateItemIds(items: Array<{ id?: string }>): void {
  const seen = new Set<string>();
  for (const item of items) {
    if (!item.id) continue;
    if (seen.has(item.id)) {
      throw new UnprocessableEntityException(
        'Sales order item id appears more than once',
      );
    }
    seen.add(item.id);
  }
}

type StoredLine = Parameters<typeof isUnchangedLine>[0] & {
  position: number;
};

/** Writes changed fields; an unchanged line only gets a position write when it moved. */
async function updateReconciledLines(
  tx: Prisma.TransactionClient,
  where: { sales_order_id: string; tenant_id: string },
  lines: SalesOrderItemCreateData[],
  storedById: Map<string, StoredLine>,
): Promise<void> {
  for (const item of lines) {
    const stored = storedById.get(item.id as string)!;
    const swapped = stored.catalog_item_id !== item.catalog_item_id;
    const unchanged = isUnchangedLine(stored, item);
    if (unchanged && stored.position === item.position) continue;
    await tx.salesOrderItem.updateMany({
      where: { ...where, id: item.id as string },
      data: unchanged
        ? { position: item.position }
        : {
            catalog_item_id: item.catalog_item_id,
            is_labor: item.is_labor,
            description: item.description,
            quantity: item.quantity,
            unit_price: item.unit_price,
            tax_rate: item.tax_rate,
            line_discount_type: item.line_discount_type,
            line_discount_value: item.line_discount_value,
            ...item.reason,
            // Answers sent with the new article are its own.
            ...(swapped ? RESET_CORE_INPUTS : {}),
            ...item.core,
            total: item.total,
            position: item.position,
          },
    });
  }
}

/**
 * Diffs the stored lines against the requested ones: updates matching ids,
 * inserts lines with a new id and deletes stored lines missing from the request.
 * Ids that belong to another order (or tenant) are rejected with 422.
 */
export async function reconcileSalesOrderItems(
  tx: Prisma.TransactionClient,
  params: {
    salesOrderId: string;
    tenantId: string;
    items: SalesOrderItemCreateData[];
    releaseLines?: SalesOrderLineReleaseCallback;
  },
): Promise<void> {
  const where = {
    sales_order_id: params.salesOrderId,
    tenant_id: params.tenantId,
  };
  const stored = await tx.salesOrderItem.findMany({
    where,
    select: {
      id: true,
      linked_line_id: true,
      returned_core_quantity: true,
      core_charge_removed: true,
      deposit_unit_net: true,
      position: true,
      catalog_item_id: true,
      is_labor: true,
      description: true,
      quantity: true,
      unit_price: true,
      tax_rate: true,
      line_discount_type: true,
      line_discount_value: true,
    },
  });
  // AUT-4908: linked lines are derived after this; a client that still sends one is ignored.
  const existing = stored.filter((row) => row.linked_line_id == null);
  const linkedIds = new Set(
    stored.flatMap((row) => (row.linked_line_id == null ? [] : [row.id])),
  );
  const existingById = new Map(existing.map((row) => [row.id, row]));
  const requestedIds = new Set<string>();
  const toInsert: SalesOrderItemCreateData[] = [];
  const toUpdate: SalesOrderItemCreateData[] = [];

  const requestedLines = params.items.filter(
    (item) => !item.id || !linkedIds.has(item.id),
  );
  for (const [index, requested] of requestedLines.entries()) {
    const item = { ...requested, position: index };
    const stored = item.id ? existingById.get(item.id) : undefined;
    if (stored) {
      requestedIds.add(stored.id);
      toUpdate.push(item);
      continue;
    }
    if (item.id && !item.generatedId) {
      throw new UnprocessableEntityException(
        'Sales order item does not belong to this order',
      );
    }
    toInsert.push(item);
  }

  const deleteIds = existing
    .map((row) => row.id)
    .filter((id) => !requestedIds.has(id));

  const reductions: SalesOrderLineReduction[] = [
    ...existing
      .filter((row) => deleteIds.includes(row.id))
      .map((row) => ({
        id: row.id,
        previousQuantity: row.quantity,
        nextQuantity: new Prisma.Decimal(0),
      })),
    ...toUpdate.flatMap((item) => {
      const stored = existingById.get(item.id as string)!;
      // Picks belong to the stored article, so swapping the article releases them all.
      const swapped = stored.catalog_item_id !== item.catalog_item_id;
      return swapped || item.quantity.lt(stored.quantity)
        ? [
            {
              id: item.id as string,
              previousQuantity: stored.quantity,
              nextQuantity: swapped ? new Prisma.Decimal(0) : item.quantity,
            },
          ]
        : [];
    }),
  ];
  if (reductions.length > 0) {
    await (params.releaseLines ?? noopSalesOrderLineRelease)(tx, reductions);
  }

  if (deleteIds.length > 0) {
    await tx.salesOrderItem.deleteMany({
      where: { ...where, id: { in: deleteIds } },
    });
  }
  await updateReconciledLines(tx, where, toUpdate, existingById);
  if (toInsert.length > 0) {
    await tx.salesOrderItem.createMany({
      data: toInsert.map((item) => ({
        id: item.id,
        tenant_id: item.tenant_id,
        catalog_item_id: item.catalog_item_id,
        is_labor: item.is_labor,
        description: item.description,
        quantity: item.quantity,
        unit_price: item.unit_price,
        tax_rate: item.tax_rate,
        line_discount_type: item.line_discount_type,
        line_discount_value: item.line_discount_value,
        ...item.reason,
        ...item.core,
        total: item.total,
        position: item.position,
        sales_order_id: params.salesOrderId,
      })),
    });
  }
  const swappedIds = toUpdate
    .filter(
      (item) =>
        existingById.get(item.id as string)!.catalog_item_id !==
        item.catalog_item_id,
    )
    .map((item) => item.id as string);
  // The linked lines of the old article go; the sync makes those of the new one.
  if (swappedIds.length > 0) {
    await tx.salesOrderItem.deleteMany({
      where: { ...where, linked_line_id: { in: swappedIds } },
    });
  }
  await proposeSalesCoreCharges(tx, params.tenantId, [
    ...swappedIds,
    ...toInsert.map((item) => item.id as string),
  ]);
  await syncSalesCoreLines(tx, {
    tenantId: params.tenantId,
    orderId: params.salesOrderId,
  });
}

/** Names why a content write found no open order: it was cancelled, handed over or invoiced meanwhile. */
async function closedOrderConflict(
  tx: Prisma.TransactionClient,
  id: string,
  tenantId: string,
  siteId: string,
): Promise<ConflictException> {
  const current = await tx.salesOrder.findFirst({
    where: { id, tenant_id: tenantId, site_id: siteId },
    select: { status: true },
  });
  if (current?.status === SalesOrderStatus.DELIVERED) {
    return orderAlreadyDelivered();
  }
  return current?.status === SalesOrderStatus.CANCELLED
    ? cancelledLockedConflict()
    : invoicedLockedConflict();
}

export async function persistSalesOrderUpdate(
  tx: Prisma.TransactionClient,
  params: {
    id: string;
    tenantId: string;
    currentStatus: SalesOrderStatus;
    nextStatus?: SalesOrderStatus;
    fieldData: Prisma.SalesOrderUncheckedUpdateManyInput;
    currentSiteId?: string | null;
    isRetargeting?: boolean;
    /** The update changes items, customer or vehicle: the write re-checks that no invoice exists. */
    touchesContent?: boolean;
  },
): Promise<void> {
  // Re-checked on the row itself: an invoice created after the pre-check must not see its order change.
  const notInvoiced: Prisma.SalesOrderWhereInput = params.touchesContent
    ? {
        status: {
          notIn: [...SALES_ORDER_CLOSED_STATUSES, SalesOrderStatus.DELIVERED],
        },
        invoice: { is: null },
      }
    : {};
  const statusChanging =
    params.nextStatus !== undefined &&
    params.nextStatus !== params.currentStatus;

  if (statusChanging) {
    await guardedStatusUpdate(bindStatusUpdateMany(tx.salesOrder), {
      id: params.id,
      tenantId: params.tenantId,
      from: params.currentStatus,
      to: params.nextStatus!,
      extraData: params.fieldData,
      extraWhere: {
        ...notInvoiced,
        ...(params.currentSiteId ? { site_id: params.currentSiteId } : {}),
      },
      conflictMessage:
        'Sales order status changed concurrently. Please refresh and try again.',
    });
    return;
  }

  const whereClause: Prisma.SalesOrderWhereInput = {
    id: params.id,
    tenant_id: params.tenantId,
    ...notInvoiced,
  };
  if (params.isRetargeting) {
    whereClause.status = SalesOrderStatus.DRAFT;
    if (params.currentSiteId) {
      whereClause.site_id = params.currentSiteId;
    }
  }

  const updateResult = await tx.salesOrder.updateMany({
    where: whereClause,
    data: params.fieldData,
  });

  if (updateResult.count === 0) {
    if (params.isRetargeting) {
      throw new ConflictException(
        'Sales order state or site changed concurrently. Please refresh.',
      );
    }
    if (params.touchesContent) {
      throw await closedOrderConflict(
        tx,
        params.id,
        params.tenantId,
        assertPersistedSiteId(
          params.currentSiteId,
          'Sales order site ownership is required',
        ),
      );
    }
    throw new NotFoundException('Sales order not found');
  }
}

/**
 * Locks the order row until the transaction ends (a touch of `updatedAt`, no raw SQL) and reads it
 * fresh, so concurrent updates of one order queue up and are checked against the committed row.
 */
export async function lockSalesOrderForUpdate(
  tx: Prisma.TransactionClient,
  params: {
    id: string;
    tenantId: string;
    /** Site the request was checked against; a retarget committed since then is a conflict. */
    siteId: string;
    authorizedSiteIds: string[];
    /** Version the client loaded: only that version is locked (409 otherwise, nothing changes). */
    expectedUpdatedAt?: string;
  },
) {
  // The touch moves `updatedAt`, so the loaded version is compared here and by no later write.
  const locked = await tx.salesOrder.updateMany({
    where: {
      id: params.id,
      tenant_id: params.tenantId,
      ...(params.expectedUpdatedAt
        ? { updatedAt: new Date(params.expectedUpdatedAt) }
        : {}),
    },
    data: { updatedAt: new Date() },
  });
  if (locked.count === 0) {
    await assertSalesOrderVersionCurrent(tx, params, params.expectedUpdatedAt);
  }
  const order = await tx.salesOrder.findFirst({
    where: {
      id: params.id,
      tenant_id: params.tenantId,
      site_id: { in: params.authorizedSiteIds },
    },
    select: {
      status: true,
      site_id: true,
      customer_id: true,
      vehicle_id: true,
      bill_to_customer_id: true,
      payer_order_number: true,
      invoice: { select: { id: true, status: true } },
    },
  });
  if (!order) throw new NotFoundException('Sales order not found');
  if (order.site_id !== params.siteId) {
    throw new ConflictException(
      'Sales order site changed concurrently. Please refresh.',
    );
  }
  return order;
}

/** Sets `total_amount` to the sum of the stored lines. Only for updates that change lines. */
export async function writeSalesOrderTotalFromLines(
  tx: Prisma.TransactionClient,
  params: { id: string; tenantId: string },
): Promise<void> {
  const { _sum } = await tx.salesOrderItem.aggregate({
    where: { sales_order_id: params.id, tenant_id: params.tenantId },
    _sum: { total: true },
  });
  await tx.salesOrder.updateMany({
    where: { id: params.id, tenant_id: params.tenantId },
    data: { total_amount: _sum.total ?? new Prisma.Decimal(0) },
  });
}

/** Orders the stored lines like the request so clients can map ids back to rows. */
export function sortItemsByRequest<T extends { items: Array<{ id: string }> }>(
  order: T,
  requested: Array<{ id?: string }> | undefined,
): T {
  const position = new Map<string, number>(
    (requested ?? []).flatMap((item, index) =>
      item.id ? [[item.id, index] as [string, number]] : [],
    ),
  );
  if (position.size === 0) return order;
  return {
    ...order,
    items: [...order.items].sort(
      // A line the request does not name is a derived one: last, so request rows keep their index.
      (a, b) =>
        (position.get(a.id) ?? position.size) -
        (position.get(b.id) ?? position.size),
    ),
  };
}
