import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { assertDeliveryDayPlausibleForOrder } from './purchase-order-delivery-date.js';
import { assertStockQuantityValid } from '../inventory/stock-quantity-unit.js';
import { PURCHASE_ORDER_ITEMS_ORDERED } from './purchase-order-item-order.js';
import {
  PartsReservationStatus,
  PurchaseOrderStatus,
  Prisma,
} from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import {
  bindStatusUpdateMany,
  guardedStatusUpdate,
} from '../common/utils/status-transition.js';
import {
  assertActiveTargetSiteMembership,
  assertPersistedSiteId,
  lockSites,
  lockSitesAndAssertActive,
} from '../site/document-retarget.helpers.js';
import { recomputeRequisitionStatus } from '../parts-requisition/parts-requisition.helpers.js';
import { createPurchaseOrderWithAllocatedNumber } from './purchase-order-number.util.js';
import { suggestedDeliveryData } from './purchase-order-delivery-suggestion.js';
import {
  lockPurchaseOrderHeader,
  lockPurchaseOrderItems,
  lockPartsReservations,
} from './purchase-lock.helpers.js';
import { assertPurchaseOrderItemsWithinLimits } from './purchase-order-limits.js';
import type { UpdatePurchaseOrderDto } from './dto/update-purchase-order.dto.js';
import {
  assertNotLastLineOfSentOrder,
  assertPurchaseOrderCanBeDeleted,
  assertPurchaseOrderItemCanBeDeleted,
  assertPurchaseOrderIsNotCompleted,
  assertVendorActiveForOrdering,
  assertVendorOrderable,
  assertPurchaseOrderItemCanBeUpdated,
  assertPurchaseOrderItemNotReplaced,
  buildPurchaseOrderItemUpdatePayload,
  extractRequisitionIdsFromReservations,
  fetchAndValidateCatalogItems,
  recomputePurchaseOrderStatus,
  toPurchaseOrderItemCreateData,
  toPurchaseOrderItemNestedCreateData,
} from './purchase-order-guards.helpers.js';
import { complainAboutCancelledGoods } from './purchase-billed-goods.cancel.js';
import { lockPurchaseOrderForChange } from './purchase-order-locks.js';
import { markSupplierOutdated } from './purchase-order-supplier-change.js';
import { recordPurchaseCreateAudit } from './purchase-order-audit.helpers.js';
import { executeFindOnePurchaseOrder } from './purchase-order-query.helpers.js';
import { mapNestedCatalogItemsForHttp } from '../inventory/catalog-item-response.mapper.js';

/** The job's order number, for the refusal that names it (AUT-3293). */
const JOB_NUMBER_SELECT = {
  workshop_task: {
    select: { workshop_order: { select: { order_number: true } } },
  },
} satisfies Prisma.WorkshopTaskLineItemSelect;

export async function recomputeLinkedRequisitions(
  tx: Prisma.TransactionClient,
  tenantId: string,
  reservations: Array<
    | { requisition_line?: { requisition_id?: string | null } | null }
    | null
    | undefined
  >,
): Promise<void> {
  const requisitionIds = extractRequisitionIdsFromReservations(reservations);
  for (const requisitionId of requisitionIds) {
    await recomputeRequisitionStatus(tx, tenantId, requisitionId);
  }
}

export async function cancelLinkedOpenReservations(
  tx: Prisma.TransactionClient,
  tenantId: string,
  reservationIds: string[],
): Promise<void> {
  if (reservationIds.length === 0) return;
  await lockPartsReservations(tx, tenantId, reservationIds);
  const cancelled = await tx.partsReservation.updateMany({
    where: {
      tenant_id: tenantId,
      id: { in: reservationIds },
      status: {
        in: [PartsReservationStatus.OPEN, PartsReservationStatus.ORDERED],
      },
      purchase_order_item_id: { not: null },
      quantity_staged: 0,
    },
    data: {
      status: PartsReservationStatus.CANCELLED,
      purchase_order_item_id: null,
      detached_at: new Date(),
    },
  });
  if (cancelled.count !== reservationIds.length) {
    throw new ConflictException(
      'A reservation slice changed while deleting the purchase order. Please refresh and try again.',
    );
  }
}

export async function cancelLinkedItemReservation(
  tx: Prisma.TransactionClient,
  tenantId: string,
  linkedReservation: { id: string } | null | undefined,
): Promise<void> {
  if (!linkedReservation) return;
  await lockPartsReservations(tx, tenantId, [linkedReservation.id]);
  const cancelled = await tx.partsReservation.updateMany({
    where: { tenant_id: tenantId, id: linkedReservation.id },
    data: {
      status: PartsReservationStatus.CANCELLED,
      purchase_order_item_id: null,
      detached_at: new Date(),
    },
  });
  if (cancelled.count !== 1) {
    throw new ConflictException(
      'A reservation slice changed while deleting the purchase order item. Please refresh and try again.',
    );
  }
}

export async function transitionReservationsToOrdered(
  tx: Prisma.TransactionClient,
  tenantId: string,
  reservationIds: string[],
): Promise<void> {
  if (reservationIds.length === 0) return;
  await tx.partsReservation.updateMany({
    where: {
      tenant_id: tenantId,
      id: { in: reservationIds },
      status: PartsReservationStatus.OPEN,
    },
    data: { status: PartsReservationStatus.ORDERED },
  });
}

export async function syncPurchaseOrderStatusAndFetch(
  tx: Prisma.TransactionClient,
  scope: { orderId: string; tenantId: string; siteId: string },
  previousStatus: PurchaseOrderStatus,
) {
  const updatedPO = await tx.purchaseOrder.findFirst({
    where: {
      id: scope.orderId,
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
    },
    include: { items: PURCHASE_ORDER_ITEMS_ORDERED },
  });
  if (!updatedPO) throw new NotFoundException('Purchase Order not found');

  const newStatus = recomputePurchaseOrderStatus(
    updatedPO.items,
    previousStatus,
  );

  if (newStatus !== previousStatus) {
    await guardedStatusUpdate(bindStatusUpdateMany(tx.purchaseOrder), {
      id: scope.orderId,
      tenantId: scope.tenantId,
      from: previousStatus,
      to: newStatus,
      conflictMessage:
        'Purchase order status changed concurrently. Please refresh and try again.',
    });
  }

  const order = await tx.purchaseOrder.findFirst({
    where: {
      id: scope.orderId,
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
    },
    include: {
      vendor: true,
      items: {
        ...PURCHASE_ORDER_ITEMS_ORDERED,
        include: { catalog_item: true },
      },
    },
  });
  return order ? mapNestedCatalogItemsForHttp(order) : null;
}

export async function executeCreatePurchaseOrder(
  prisma: PrismaService,
  tenantId: string,
  siteId: string,
  vendorId: string,
  items: { catalogItemId: string; quantity: number; unitCost?: number }[],
  confirmOtherBrands?: boolean,
) {
  assertPurchaseOrderItemsWithinLimits(items);
  const vendor = await prisma.vendor.findFirst({
    where: { id: vendorId, tenant_id: tenantId },
    include: { supportedBrands: true },
  });
  assertVendorOrderable(vendor);

  await fetchAndValidateCatalogItems(
    prisma,
    tenantId,
    items,
    vendor,
    undefined,
    confirmOtherBrands,
  );

  return prisma.$transaction(async (tx) => {
    await lockSitesAndAssertActive(tx, tenantId, [siteId]);

    const delivery = await suggestedDeliveryData(
      tx,
      { tenantId, siteId, vendorId },
      vendor,
    );
    const order = await createPurchaseOrderWithAllocatedNumber(
      tx,
      tenantId,
      new Date(),
      (orderNumber) =>
        tx.purchaseOrder.create({
          data: {
            tenant_id: tenantId,
            site_id: siteId,
            vendor_id: vendorId,
            order_number: orderNumber,
            status: PurchaseOrderStatus.DRAFT,
            ...delivery,
            items: {
              create: items.map((i, index) =>
                toPurchaseOrderItemNestedCreateData(tenantId, i, index),
              ),
            },
          },
          include: { items: PURCHASE_ORDER_ITEMS_ORDERED },
        }),
    );
    await recordPurchaseCreateAudit(tx, 'PurchaseOrder', [order]);
    await recordPurchaseCreateAudit(tx, 'PurchaseOrderItem', order.items);
    return order;
  });
}

export async function executeAddItemsToPurchaseOrder(
  prisma: PrismaService,
  tenantId: string,
  siteId: string,
  orderId: string,
  items: { catalogItemId: string; quantity: number; unitCost?: number }[],
  confirmOtherBrands?: boolean,
) {
  assertPurchaseOrderItemsWithinLimits(items);
  const po = await prisma.purchaseOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    include: {
      vendor: { include: { supportedBrands: true } },
      items: PURCHASE_ORDER_ITEMS_ORDERED,
    },
  });
  if (!po) throw new NotFoundException('Purchase Order not found');
  assertPurchaseOrderIsNotCompleted(po.status);
  assertVendorActiveForOrdering(po.vendor);

  await fetchAndValidateCatalogItems(
    prisma,
    tenantId,
    items,
    po.vendor,
    po.items,
    confirmOtherBrands,
  );

  return prisma.$transaction(async (tx) => {
    const nextLineNo =
      Math.max(-1, ...po.items.map((existing) => existing.line_no)) + 1;
    // Sequential so the lines get distinct, increasing createdAt as well.
    const created = [];
    for (const [index, i] of items.entries()) {
      created.push(
        await tx.purchaseOrderItem.create({
          data: toPurchaseOrderItemCreateData(
            tenantId,
            i,
            orderId,
            nextLineNo + index,
          ),
        }),
      );
    }
    await recordPurchaseCreateAudit(tx, 'PurchaseOrderItem', created);
    await markSupplierOutdated(tx, tenantId, po);

    return syncPurchaseOrderStatusAndFetch(
      tx,
      { orderId, tenantId, siteId },
      po.status,
    );
  });
}

async function loadAndAssertOrderForMarkAsSent(
  tx: Prisma.TransactionClient,
  id: string,
  tenantId: string,
  siteId: string,
  orderAtRequestStart: boolean,
) {
  const order = await tx.purchaseOrder.findFirst({
    where: { id, tenant_id: tenantId, site_id: siteId },
    include: {
      vendor: { select: { is_active: true } },
      items: {
        select: {
          id: true,
          parts_reservation: {
            select: {
              id: true,
              requisition_line: { select: { requisition_id: true } },
            },
          },
        },
      },
    },
  });

  if (!order) {
    if (orderAtRequestStart) {
      throw new ConflictException(
        'Purchase order was deleted concurrently. Please refresh and try again.',
      );
    }
    throw new NotFoundException('Purchase Order not found');
  }

  if (order.status !== PurchaseOrderStatus.DRAFT) {
    throw new BadRequestException(
      'Only DRAFT purchase orders can be marked as sent',
    );
  }

  if (order.items.length === 0) {
    throw new UnprocessableEntityException({
      code: 'PURCHASE_ORDER_NO_ITEMS',
      message: 'Add at least one item before marking the order as sent.',
    });
  }

  assertVendorActiveForOrdering(order.vendor);

  const persistedSiteId = assertPersistedSiteId(
    order.site_id,
    'Purchase order site ownership is required',
  );
  await lockSitesAndAssertActive(
    tx,
    tenantId,
    [persistedSiteId],
    'FOR NO KEY UPDATE',
  );

  return { order, persistedSiteId };
}

/**
 * The site before the rows of the order, as when ordering shortages. `FOR NO KEY UPDATE`: a job cancellation that
 * holds a slice of this order still books stock at the site.
 */
export async function lockPurchaseOrderForSending(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  orderId: string,
): Promise<void> {
  await lockSites(tx, tenantId, [siteId], 'FOR NO KEY UPDATE');
  await lockPurchaseOrderForChange(tx, tenantId, orderId);
}

export async function executeMarkAsSent(
  tx: Prisma.TransactionClient,
  id: string,
  tenantId: string,
  siteId: string,
  orderAtRequestStart: boolean,
) {
  await lockPurchaseOrderForSending(tx, tenantId, siteId, id);

  const { order, persistedSiteId } = await loadAndAssertOrderForMarkAsSent(
    tx,
    id,
    tenantId,
    siteId,
    orderAtRequestStart,
  );

  const linkedReservations = order.items
    .map((item) => item.parts_reservation)
    .filter((reservation): reservation is NonNullable<typeof reservation> =>
      Boolean(reservation),
    );
  const reservationIds = linkedReservations.map((r) => r.id);

  await guardedStatusUpdate(bindStatusUpdateMany(tx.purchaseOrder), {
    id,
    tenantId,
    from: PurchaseOrderStatus.DRAFT,
    to: PurchaseOrderStatus.SENT,
    extraWhere: { site_id: persistedSiteId },
    extraData: { sent_at: new Date() },
    conflictMessage:
      'Purchase order status changed concurrently. Please refresh and try again.',
  });

  await transitionReservationsToOrdered(tx, tenantId, reservationIds);
  await recomputeLinkedRequisitions(tx, tenantId, linkedReservations);

  const updated = await tx.purchaseOrder.findFirst({
    where: { id, tenant_id: tenantId, site_id: siteId },
    include: {
      vendor: true,
      items: {
        ...PURCHASE_ORDER_ITEMS_ORDERED,
        include: { catalog_item: true },
      },
    },
  });

  if (!updated) {
    throw new NotFoundException('Purchase Order not found');
  }

  return mapNestedCatalogItemsForHttp(updated);
}

export async function executeRemovePurchaseOrder(
  tx: Prisma.TransactionClient,
  id: string,
  tenantId: string,
  siteId: string,
): Promise<{ id: string }> {
  await lockPurchaseOrderForChange(tx, tenantId, id);

  const order = await tx.purchaseOrder.findFirst({
    where: { id, tenant_id: tenantId, site_id: siteId },
    include: {
      items: {
        include: {
          purchase_invoice_lines: true,
          parts_reservation: {
            select: {
              id: true,
              quantity_staged: true,
              requisition_line: { select: { requisition_id: true } },
            },
          },
        },
      },
    },
  });

  if (!order) {
    throw new NotFoundException('Purchase Order not found');
  }

  assertPurchaseOrderCanBeDeleted(order);

  const linkedReservations = order.items
    .map((item) => item.parts_reservation)
    .filter((reservation): reservation is NonNullable<typeof reservation> =>
      Boolean(reservation),
    );
  const reservationIds = linkedReservations.map((r) => r.id);

  await cancelLinkedOpenReservations(tx, tenantId, reservationIds);

  await tx.purchaseOrderItem.deleteMany({
    where: { purchase_order_id: id, tenant_id: tenantId },
  });

  const deleteResult = await tx.purchaseOrder.deleteMany({
    where: { id, tenant_id: tenantId, status: PurchaseOrderStatus.DRAFT },
  });

  if (deleteResult.count === 0) {
    throw new ConflictException(
      'Purchase order status changed concurrently or was already deleted.',
    );
  }

  await recomputeLinkedRequisitions(tx, tenantId, linkedReservations);

  return { id };
}

export async function executeDeleteItemFromPurchaseOrder(
  tx: Prisma.TransactionClient,
  orderId: string,
  itemId: string,
  tenantId: string,
  siteId: string,
  complaintForBilledGoods = false,
  { supplierAlreadyInformed = false } = {},
) {
  await lockPurchaseOrderForChange(tx, tenantId, orderId, [itemId]);

  const po = await tx.purchaseOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    include: {
      _count: { select: { items: true } },
      items: {
        where: { id: itemId },
        include: {
          replaced_by: { select: { id: true } },
          replaces: { select: { id: true } },
          _count: { select: { receipt_lines: true } },
          parts_reservation: {
            select: {
              id: true,
              quantity_staged: true,
              requisition_line: { select: { requisition_id: true } },
              workshop_task_line_item: { select: JOB_NUMBER_SELECT },
            },
          },
        },
      },
    },
  });
  if (!po) throw new NotFoundException('Purchase Order not found');

  const poItem = po.items[0];
  if (!poItem)
    throw new BadRequestException('Item not found in this purchase order');

  assertPurchaseOrderIsNotCompleted(po.status);
  assertPurchaseOrderItemNotReplaced(poItem);
  assertPurchaseOrderItemCanBeDeleted(po.status, poItem);
  assertNotLastLineOfSentOrder(po, po._count.items);

  await complainAboutCancelledGoods(
    tx,
    tenantId,
    [{ itemId, stillExpected: 0 }],
    complaintForBilledGoods,
  );
  await cancelLinkedItemReservation(tx, tenantId, poItem.parts_reservation);

  const deleteResult = await tx.purchaseOrderItem.deleteMany({
    where: { id: itemId, tenant_id: tenantId },
  });

  if (deleteResult.count === 0) {
    throw new NotFoundException('Purchase order item not found');
  }
  if (!supplierAlreadyInformed) {
    await markSupplierOutdated(tx, tenantId, po);
  }

  const updated = await syncPurchaseOrderStatusAndFetch(
    tx,
    { orderId, tenantId, siteId },
    po.status,
  );

  const requisitionId =
    poItem.parts_reservation?.requisition_line?.requisition_id;
  if (requisitionId) {
    await recomputeRequisitionStatus(tx, tenantId, requisitionId);
  }

  return updated;
}

/** A save that repeats the stored values tells the supplier nothing new. */
function changesSupplierLine(
  item: {
    quantity: Prisma.Decimal;
    unit_cost: Prisma.Decimal | null;
    replaces?: unknown[];
  },
  updates: { quantity?: number; unitCost?: number },
): boolean {
  // A replacement line is not on the order the supplier got (AUT-4581).
  if (item.replaces?.length) return false;
  const differs = (stored: Prisma.Decimal | null, next?: number) =>
    next !== undefined &&
    (stored === null || !new Prisma.Decimal(stored).eq(next));
  return (
    differs(item.quantity, updates.quantity) ||
    differs(item.unit_cost, updates.unitCost)
  );
}

export async function executeUpdatePurchaseOrderItem(
  tx: Prisma.TransactionClient,
  orderId: string,
  itemId: string,
  tenantId: string,
  siteId: string,
  {
    complaintForBilledGoods = false,
    ...updates
  }: {
    quantity?: number;
    unitCost?: number;
    complaintForBilledGoods?: boolean;
  },
) {
  assertPurchaseOrderItemsWithinLimits([updates]);
  await lockPurchaseOrderHeader(tx, tenantId, orderId);
  await lockPurchaseOrderItems(tx, tenantId, [itemId]);

  const po = await tx.purchaseOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    include: {
      items: {
        include: {
          parts_reservation: {
            include: {
              workshop_task_line_item: { select: JOB_NUMBER_SELECT },
            },
          },
          replaced_by: { select: { id: true } },
          replaces: { select: { id: true } },
        },
      },
    },
  });
  if (!po) throw new NotFoundException('Purchase Order not found');

  const poItem = po.items.find((i) => i.id === itemId);
  if (!poItem)
    throw new BadRequestException('Item not found in this purchase order');

  assertPurchaseOrderIsNotCompleted(po.status);
  if (updates.quantity !== undefined) {
    assertPurchaseOrderItemNotReplaced(poItem);
  }
  assertPurchaseOrderItemCanBeUpdated(poItem, updates);
  if (updates.quantity !== undefined) {
    const catalogItem = await tx.catalogItem.findFirst({
      where: { id: poItem.catalog_item_id, tenant_id: tenantId },
      select: { unit: true },
    });
    assertStockQuantityValid({
      unit: catalogItem?.unit,
      quantity: updates.quantity,
    });
  }

  // AUT-4594: a lower quantity cancels goods a posted bill may wait for.
  if (
    updates.quantity !== undefined &&
    new Prisma.Decimal(poItem.quantity).gt(updates.quantity)
  ) {
    await complainAboutCancelledGoods(
      tx,
      tenantId,
      [
        {
          itemId,
          stillExpected: Prisma.Decimal.max(
            new Prisma.Decimal(updates.quantity).minus(
              poItem.quantity_received,
            ),
            0,
          ),
        },
      ],
      complaintForBilledGoods,
    );
  }

  const { where, data } = buildPurchaseOrderItemUpdatePayload(
    itemId,
    tenantId,
    updates,
  );

  const updateResult = await tx.purchaseOrderItem.updateMany({
    where,
    data,
  });

  if (updateResult.count === 0) {
    if (updates.unitCost !== undefined) {
      throw new ConflictException(
        'Cannot update unit cost on a purchase order item that has already received goods.',
      );
    }
    throw new NotFoundException('Purchase order item not found');
  }

  if (changesSupplierLine(poItem, updates)) {
    await markSupplierOutdated(tx, tenantId, po);
  }

  return syncPurchaseOrderStatusAndFetch(
    tx,
    { orderId, tenantId, siteId },
    po.status,
  );
}

export async function executeRetargetPurchaseOrderSite(
  prisma: PrismaService,
  tenantContext: TenantContextService,
  id: string,
  tenantId: string,
  existing: { site_id: string | null; status: PurchaseOrderStatus },
  dto: UpdatePurchaseOrderDto,
): Promise<void> {
  if (existing.status !== PurchaseOrderStatus.DRAFT) {
    throw new UnprocessableEntityException(
      'Purchase order site can only be changed while in DRAFT status',
    );
  }

  await assertActiveTargetSiteMembership(
    prisma,
    tenantContext,
    tenantId,
    dto.siteId!,
  );

  await prisma.$transaction(async (tx) => {
    await lockSitesAndAssertActive(
      tx,
      tenantId,
      [existing.site_id, dto.siteId].filter((s): s is string => Boolean(s)),
    );

    const updateResult = await tx.purchaseOrder.updateMany({
      where: {
        id,
        tenant_id: tenantId,
        site_id: existing.site_id,
        status: PurchaseOrderStatus.DRAFT,
        ...(dto.expectedSiteId ? { site_id: dto.expectedSiteId } : {}),
      },
      data: {
        site_id: dto.siteId,
      },
    });

    if (updateResult.count === 0) {
      throw new ConflictException(
        'Purchase order state or site changed concurrently. Please refresh.',
      );
    }
  });
}

export async function executeUpdatePurchaseOrder(
  prisma: PrismaService,
  tenantContext: TenantContextService,
  tenantId: string,
  authorizedSiteIds: string[],
  id: string,
  dto: UpdatePurchaseOrderDto,
) {
  const existing = await prisma.purchaseOrder.findFirst({
    where: {
      id,
      tenant_id: tenantId,
      site_id: { in: authorizedSiteIds },
    },
    include: { items: PURCHASE_ORDER_ITEMS_ORDERED },
  });

  if (!existing) {
    throw new NotFoundException(`Purchase order ${id} not found`);
  }

  if (
    dto.expectedSiteId !== undefined &&
    existing.site_id &&
    dto.expectedSiteId !== existing.site_id
  ) {
    throw new ConflictException(
      'Purchase order site changed concurrently. Please refresh.',
    );
  }

  const isRetargeting =
    dto.siteId !== undefined && dto.siteId !== existing.site_id;

  if (isRetargeting) {
    await executeRetargetPurchaseOrderSite(
      prisma,
      tenantContext,
      id,
      tenantId,
      existing,
      dto,
    );
  }

  if (dto.expectedDeliveryDate !== undefined) {
    await updateExpectedDeliveryDate(
      prisma,
      tenantId,
      existing,
      dto.expectedDeliveryDate,
      dto.confirmDeliveryDate,
    );
  }

  if (dto.supplierNote !== undefined) {
    await updateSupplierNote(prisma, tenantId, existing.id, dto.supplierNote);
  }

  return executeFindOnePurchaseOrder(prisma, tenantId, authorizedSiteIds, id);
}

/** AUT-3299: the supplier reads the remark with the order, so it is fixed once the order is sent. */
async function updateSupplierNote(
  prisma: PrismaService,
  tenantId: string,
  id: string,
  note: string | null,
) {
  const result = await prisma.purchaseOrder.updateMany({
    where: { id, tenant_id: tenantId, status: PurchaseOrderStatus.DRAFT },
    data: { supplier_note: note?.trim() || null },
  });
  if (result.count === 0) {
    throw new ConflictException(
      'The remark can only be changed on a draft purchase order.',
    );
  }
}

/** `YYYY-MM-DD` to a calendar day; rejects impossible dates such as 2026-02-31. */
function parseDeliveryDay(value: string): Date {
  const day = new Date(`${value}T00:00:00.000Z`);
  const year = day.getUTCFullYear();
  if (
    Number.isNaN(day.getTime()) ||
    day.toISOString().slice(0, 10) !== value ||
    year < 2000 ||
    year > 2100
  ) {
    throw new BadRequestException(
      'expectedDeliveryDate must be a valid date between 2000 and 2100',
    );
  }
  return day;
}

async function updateExpectedDeliveryDate(
  prisma: PrismaService,
  tenantId: string,
  existing: {
    id: string;
    site_id: string | null;
    status: PurchaseOrderStatus;
    createdAt: Date;
    expected_delivery_date: Date | null;
  },
  value: string | null,
  confirmed: boolean | undefined,
) {
  assertPurchaseOrderIsNotCompleted(existing.status);
  const day = value === null ? null : parseDeliveryDay(value);
  const isUnchanged =
    day?.getTime() === existing.expected_delivery_date?.getTime();
  if (value !== null && !confirmed && !isUnchanged) {
    await assertDeliveryDayPlausibleForOrder(prisma, tenantId, existing, value);
  }
  const result = await prisma.purchaseOrder.updateMany({
    where: {
      id: existing.id,
      tenant_id: tenantId,
      status: {
        notIn: [PurchaseOrderStatus.COMPLETED, PurchaseOrderStatus.CANCELLED],
      },
    },
    data: { expected_delivery_date: day },
  });
  if (result.count === 0) {
    throw new ConflictException(
      'Purchase order was completed or cancelled concurrently. Please refresh.',
    );
  }
}
