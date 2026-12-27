import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { assertCatalogItemsOrderable } from '../inventory/catalog-item-lifecycle.js';
import { assertStockQuantityValid } from '../inventory/stock-quantity-unit.js';
import {
  PartsReservationStatus,
  PurchaseOrderStatus,
  Prisma,
} from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { PURCHASE_ERROR_CODES } from './purchase.constants.js';
import { assertOtherBrandsConfirmed } from './vendor-brand.js';

/** The job a reserved line was ordered for, as the guards read it. */
type ReservedLine = {
  status?: PartsReservationStatus;
  detached_at?: Date | null;
  quantity?: Prisma.Decimal | number;
  quantity_received?: Prisma.Decimal | number;
  quantity_staged: Prisma.Decimal | number;
  workshop_task_line_item?: {
    workshop_task: { workshop_order: { order_number: string } };
  };
};

const jobNumberOf = (reservation: ReservedLine): string =>
  reservation.workshop_task_line_item?.workshop_task.workshop_order
    .order_number ?? '';

/**
 * The line keeps what it received plus what the job still waits for. Without a tote the received units leave the
 * reservation, so its quantity alone is too little. A released reservation asks for nothing (AUT-3293).
 */
function assertKeepsJobQuantity(
  poItem: {
    quantity_received: Prisma.Decimal | number;
    parts_reservation?: ReservedLine | null;
  },
  quantity: number | undefined,
): void {
  const reservation = poItem.parts_reservation;
  if (quantity === undefined || !reservation || reservation.detached_at) return;
  if (reservation.status === PartsReservationStatus.CANCELLED) return;
  const outstanding = new Prisma.Decimal(reservation.quantity ?? 0).sub(
    reservation.quantity_received ?? 0,
  );
  const needed = new Prisma.Decimal(poItem.quantity_received).add(
    Prisma.Decimal.max(outstanding, 0),
  );
  if (needed.lte(quantity)) return;
  throw new ConflictException({
    code: PURCHASE_ERROR_CODES.PURCHASE_ORDER_ITEM_RESERVED,
    message: `Job ${jobNumberOf(reservation)} needs ${needed.toString()} of this part.`,
    orderNumber: jobNumberOf(reservation),
    quantity: needed.toString(),
  });
}

/** A deactivated vendor takes no new orders and no dispatch; open orders stay serviceable (AUT-2574). */
/** The vendor exists (404) and may take orders (409 while inactive). */
export function assertVendorOrderable<T extends { is_active?: boolean }>(
  vendor: T | null,
): asserts vendor is T {
  if (!vendor) throw new NotFoundException('Vendor not found');
  assertVendorActiveForOrdering(vendor);
}

export function assertVendorActiveForOrdering(vendor: {
  is_active?: boolean;
}): void {
  if (vendor.is_active === false) {
    throw new ConflictException({
      code: PURCHASE_ERROR_CODES.PURCHASE_ORDER_VENDOR_INACTIVE,
      message: 'The vendor is inactive.',
    });
  }
}

import Decimal = Prisma.Decimal;

export function recomputePurchaseOrderStatus(
  items: Array<{
    quantity: number | Decimal;
    quantity_received: number | Decimal;
  }>,
  previousStatus?: PurchaseOrderStatus,
): PurchaseOrderStatus {
  if (items.length === 0) {
    // A sent order never falls back to DRAFT (AUT-2575); the last line cannot be deleted, the order is cancelled.
    return previousStatus === PurchaseOrderStatus.SENT
      ? PurchaseOrderStatus.SENT
      : PurchaseOrderStatus.DRAFT;
  }

  const totalQuantity = items.reduce(
    (sum, item) => sum.add(new Decimal(item.quantity)),
    new Decimal(0),
  );
  const totalReceived = items.reduce(
    (sum, item) => sum.add(new Decimal(item.quantity_received)),
    new Decimal(0),
  );
  const totalRemaining = totalQuantity.sub(totalReceived);

  if (totalRemaining.lte(0)) {
    return PurchaseOrderStatus.COMPLETED;
  }
  if (totalReceived.gt(0)) {
    return PurchaseOrderStatus.PARTIAL;
  }
  return previousStatus === PurchaseOrderStatus.SENT
    ? PurchaseOrderStatus.SENT
    : PurchaseOrderStatus.DRAFT;
}

export function validateCatalogItemsForVendor(
  items: { catalogItemId: string; quantity?: number }[],
  catalogItemsMap: Map<
    string,
    Prisma.CatalogItemGetPayload<{ include: { brand: true } }>
  >,
  vendor: {
    name: string;
    supportedBrands: Array<{ id: number | string; name: string }>;
  },
  existingPoItems?: Array<{ catalog_item_id: string }>,
  confirmOtherBrands?: boolean,
): void {
  const ordered = [];
  for (const item of items) {
    const catalogItem = catalogItemsMap.get(item.catalogItemId);
    if (!catalogItem) {
      throw new NotFoundException({
        code: 'CATALOG_ITEM_NOT_FOUND',
        message: 'Catalog item not found.',
      });
    }
    if (item.quantity !== undefined) {
      assertStockQuantityValid({
        unit: catalogItem.unit,
        quantity: item.quantity,
      });
    }

    ordered.push(catalogItem);

    if (existingPoItems) {
      const existingItem = existingPoItems.find(
        (i) => i.catalog_item_id === item.catalogItemId,
      );
      if (existingItem) {
        throw new BadRequestException(
          `Item ${catalogItem.name} is already in this purchase order`,
        );
      }
    }
  }
  assertOtherBrandsConfirmed(vendor, ordered, confirmOtherBrands);
}

export async function fetchAndValidateCatalogItems(
  prisma: PrismaService,
  tenantId: string,
  items: { catalogItemId: string; quantity?: number }[],
  vendor: {
    name: string;
    supportedBrands: Array<{ id: number | string; name: string }>;
  },
  existingPoItems?: Array<{ catalog_item_id: string }>,
  confirmOtherBrands?: boolean,
): Promise<void> {
  const seenIds = new Set<string>();
  for (const item of items) {
    if (seenIds.has(item.catalogItemId)) {
      throw new BadRequestException(
        `Duplicate item in request: ${item.catalogItemId}`,
      );
    }
    seenIds.add(item.catalogItemId);
  }

  const itemIds = items.map((i) => i.catalogItemId);
  await assertCatalogItemsOrderable(prisma, tenantId, itemIds);
  const catalogItems = await prisma.catalogItem.findMany({
    where: { tenant_id: tenantId, id: { in: itemIds } },
    include: { brand: true },
  });

  const catalogItemsMap = new Map(catalogItems.map((c) => [c.id, c]));
  validateCatalogItemsForVendor(
    items,
    catalogItemsMap,
    vendor,
    existingPoItems,
    confirmOtherBrands,
  );
}

export function toPurchaseOrderItemCreateData(
  tenantId: string,
  item: { catalogItemId: string; quantity: number; unitCost?: number },
  orderId: string,
  lineNo: number,
): Prisma.PurchaseOrderItemUncheckedCreateInput {
  return {
    tenant_id: tenantId,
    line_no: lineNo,
    purchase_order_id: orderId,
    catalog_item_id: item.catalogItemId,
    quantity: item.quantity,
    unit_cost: item.unitCost,
    quantity_received: 0,
  };
}

export function toPurchaseOrderItemNestedCreateData(
  tenantId: string,
  item: { catalogItemId: string; quantity: number; unitCost?: number },
  lineNo: number,
): Prisma.PurchaseOrderItemUncheckedCreateWithoutPurchase_orderInput {
  return {
    tenant_id: tenantId,
    line_no: lineNo,
    catalog_item_id: item.catalogItemId,
    quantity: item.quantity,
    unit_cost: item.unitCost,
    quantity_received: 0,
  };
}

function hasAnyReceivedItems(
  items: Array<{ quantity_received: Decimal | number }>,
): boolean {
  return items.some((item) => new Decimal(item.quantity_received).gt(0));
}

function hasAnyStagedReservations(
  items: Array<{
    parts_reservation?: { quantity_staged: Decimal | number } | null;
  }>,
): boolean {
  return items.some(
    (item) =>
      item.parts_reservation &&
      new Decimal(item.parts_reservation.quantity_staged).gt(0),
  );
}

function toQuantityInvoicedNumber(value?: Decimal | number | null): number {
  if (!value) return 0;
  if (typeof (value as { toNumber?: () => number }).toNumber === 'function') {
    return (value as { toNumber: () => number }).toNumber();
  }
  return Number(value);
}

function hasAnyInvoicedItems(
  items: Array<{
    quantity_invoiced?: Decimal | number | null;
    purchase_invoice_lines?: unknown[];
  }>,
): boolean {
  return items.some((item) => {
    const numericQty = toQuantityInvoicedNumber(item.quantity_invoiced);
    return (
      numericQty > 0 ||
      (item.purchase_invoice_lines && item.purchase_invoice_lines.length > 0)
    );
  });
}

export function assertPurchaseOrderCanBeDeleted(order: {
  status: PurchaseOrderStatus;
  sent_at?: Date | null;
  items: Array<{
    quantity_received: Decimal | number;
    quantity_invoiced?: Decimal | number | null;
    purchase_invoice_lines: unknown[];
    parts_reservation?: { quantity_staged: Decimal | number } | null;
  }>;
}): void {
  if (order.status !== PurchaseOrderStatus.DRAFT || order.sent_at) {
    throw new ConflictException({
      code: PURCHASE_ERROR_CODES.PURCHASE_ORDER_SENT_USE_CANCEL,
      message:
        'Only DRAFT purchase orders that were never sent can be deleted. Cancel a sent order instead.',
    });
  }

  if (hasAnyReceivedItems(order.items)) {
    throw new ConflictException(
      'Purchase order cannot be deleted because items were already received.',
    );
  }

  if (hasAnyStagedReservations(order.items)) {
    throw new ConflictException(
      'Purchase order cannot be deleted because linked reservation slices are staged.',
    );
  }

  if (hasAnyInvoicedItems(order.items)) {
    throw new BadRequestException(
      'Purchase order cannot be deleted because it is linked to purchase invoices.',
    );
  }
}

/** Completed and cancelled orders are read-only: no lines, receipts or invoice references change any more. */
export function assertPurchaseOrderIsNotCompleted(
  status: PurchaseOrderStatus,
): void {
  if (status === PurchaseOrderStatus.CANCELLED) {
    throw new ConflictException({
      code: PURCHASE_ERROR_CODES.PURCHASE_ORDER_CANCELLED_READ_ONLY,
      message:
        'A cancelled purchase order is read-only. Create a new purchase order instead.',
    });
  }
  if (status === PurchaseOrderStatus.COMPLETED) {
    throw new ConflictException({
      code: PURCHASE_ERROR_CODES.PURCHASE_ORDER_COMPLETED_READ_ONLY,
      message:
        'A completed purchase order is read-only. Create a new purchase order instead.',
    });
  }
}

/** Deleting the only line of a sent order would silently turn it back into a draft: it is cancelled instead. */
export function assertNotLastLineOfSentOrder(
  order: { status: PurchaseOrderStatus; sent_at?: Date | null },
  lineCount: number,
): void {
  if (lineCount > 1) return;
  if (order.status !== PurchaseOrderStatus.DRAFT || order.sent_at) {
    throw new ConflictException({
      code: PURCHASE_ERROR_CODES.PURCHASE_ORDER_LAST_ITEM_USE_CANCEL,
      message:
        'The last line of a sent purchase order cannot be deleted. Cancel the order instead.',
    });
  }
}

/** AUT-4581: a line with a replacement changes only through the replacement (undo). */
export function assertPurchaseOrderItemNotReplaced(item: {
  replaced_by?: unknown[];
  replaces?: unknown[];
}): void {
  if ((item.replaced_by?.length ?? 0) + (item.replaces?.length ?? 0) > 0) {
    throw new ConflictException({
      code: PURCHASE_ERROR_CODES.PURCHASE_ORDER_ITEM_REPLACED,
      message: 'This line has a replacement part. Undo the replacement first.',
    });
  }
}

export function assertPurchaseOrderItemCanBeDeleted(
  poStatus: PurchaseOrderStatus,
  item: {
    quantity_received: Decimal | number;
    parts_reservation?: ReservedLine | null;
    _count?: { receipt_lines: number };
  },
): void {
  if (new Decimal(item.quantity_received).gt(0)) {
    throw new BadRequestException(
      'Cannot delete an item that has already been received',
    );
  }

  // A reversed receipt still names the line: its record stays.
  if (item._count?.receipt_lines) {
    throw new ConflictException({
      code: PURCHASE_ERROR_CODES.PURCHASE_ORDER_ITEM_HAS_RECEIPTS,
      message:
        'A line with a goods receipt cannot be deleted, also after a reversal.',
    });
  }

  const linkedReservation = item.parts_reservation;
  if (linkedReservation) {
    if (
      poStatus !== PurchaseOrderStatus.DRAFT ||
      new Decimal(linkedReservation.quantity_staged).gt(0)
    ) {
      throw new ConflictException({
        code: PURCHASE_ERROR_CODES.PURCHASE_ORDER_ITEM_RESERVED_SENT,
        message: `This line was sent for job ${jobNumberOf(linkedReservation)}. Cancel the line instead.`,
        orderNumber: jobNumberOf(linkedReservation),
      });
    }
  }
}

export function assertPurchaseOrderItemCanBeUpdated(
  poItem: {
    quantity_received: Decimal | number;
    parts_reservation?: ReservedLine | null;
  },
  updates: { quantity?: number; unitCost?: number },
): void {
  assertKeepsJobQuantity(poItem, updates.quantity);

  if (
    updates.quantity !== undefined &&
    new Decimal(updates.quantity).lt(poItem.quantity_received)
  ) {
    throw new BadRequestException(
      `Cannot reduce quantity below ${poItem.quantity_received.toString()} already received`,
    );
  }
}

export function buildPurchaseOrderItemUpdatePayload(
  itemId: string,
  tenantId: string,
  updates: { quantity?: number; unitCost?: number },
): {
  where: Prisma.PurchaseOrderItemWhereInput;
  data: Prisma.PurchaseOrderItemUpdateInput;
} {
  const data: Prisma.PurchaseOrderItemUpdateInput = {};
  if (updates.quantity !== undefined) data.quantity = updates.quantity;
  if (updates.unitCost !== undefined) data.unit_cost = updates.unitCost;

  const where: Prisma.PurchaseOrderItemWhereInput = {
    id: itemId,
    tenant_id: tenantId,
    // After a receipt the price stays; a missing one can still be added (AUT-3291).
    ...(updates.unitCost !== undefined
      ? { OR: [{ quantity_received: new Decimal(0) }, { unit_cost: null }] }
      : {}),
  };

  return { where, data };
}

export function extractRequisitionIdsFromReservations(
  reservations: Array<
    | { requisition_line?: { requisition_id?: string | null } | null }
    | null
    | undefined
  >,
): string[] {
  return [
    ...new Set(
      reservations
        .map((reservation) => reservation?.requisition_line?.requisition_id)
        .filter((value): value is string => Boolean(value)),
    ),
  ];
}
