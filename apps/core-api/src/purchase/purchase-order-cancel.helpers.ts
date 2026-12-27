import { ConflictException, NotFoundException } from '@nestjs/common';
import { PurchaseOrderStatus, type Prisma } from '@prisma/client';
import {
  bindStatusUpdateMany,
  guardedStatusUpdate,
} from '../common/utils/status-transition.js';
import { mapNestedCatalogItemsForHttp } from '../inventory/catalog-item-response.mapper.js';
import { PURCHASE_ORDER_ITEMS_ORDERED } from './purchase-order-item-order.js';
import {
  lockPurchaseOrderHeader,
  lockPurchaseOrderItems,
} from './purchase-lock.helpers.js';
import { recomputeLinkedRequisitions } from './purchase-order-mutation.helpers.js';
import { complainAboutCancelledGoods } from './purchase-billed-goods.cancel.js';
import { releaseUndeliveredReservations } from './purchase-order-cancel-reservations.js';
import { assertPurchaseOrderIsNotCompleted } from './purchase-order-guards.helpers.js';
import { supplierOutdatedData } from './purchase-order-supplier-change.js';
import { PURCHASE_ERROR_CODES } from './purchase.constants.js';

/** Sent and partially received orders are cancelled; a draft that was sent once (legacy rows) too. */
export function assertPurchaseOrderCanBeCancelled(order: {
  status: PurchaseOrderStatus;
  sent_at: Date | null;
}): void {
  assertPurchaseOrderIsNotCompleted(order.status);
  const sentOnce =
    order.status === PurchaseOrderStatus.SENT ||
    order.status === PurchaseOrderStatus.PARTIAL ||
    (order.status === PurchaseOrderStatus.DRAFT && order.sent_at !== null);
  if (!sentOnce) {
    throw new ConflictException({
      code: PURCHASE_ERROR_CODES.PURCHASE_ORDER_CANCEL_NOT_ALLOWED,
      message:
        'Only sent or partially received purchase orders can be cancelled. Delete a draft instead.',
    });
  }
}

/**
 * Cancels a sent order ("Rest stornieren" when goods already arrived): status CANCELLED with reason and time (the
 * audit diff carries user, reason, old and new status), the undelivered part of the reservation slices is released,
 * goods receipts and delivered quantities stay.
 */
export async function executeCancelPurchaseOrder(
  tx: Prisma.TransactionClient,
  id: string,
  tenantId: string,
  siteId: string,
  reason: string,
  complaintForBilledGoods = false,
  { supplierAlreadyInformed = false } = {},
) {
  await lockPurchaseOrderHeader(tx, tenantId, id);
  const order = await tx.purchaseOrder.findFirst({
    where: { id, tenant_id: tenantId, site_id: siteId },
    include: {
      items: {
        select: {
          id: true,
          parts_reservation: {
            select: {
              id: true,
              status: true,
              quantity: true,
              quantity_received: true,
              quantity_consumed: true,
              quantity_staged: true,
              quantity_returned: true,
              requisition_line: { select: { requisition_id: true } },
            },
          },
        },
      },
    },
  });
  if (!order) throw new NotFoundException('Purchase Order not found');
  assertPurchaseOrderCanBeCancelled(order);

  await lockPurchaseOrderItems(
    tx,
    tenantId,
    order.items.map((item) => item.id),
  );
  await complainAboutCancelledGoods(
    tx,
    tenantId,
    order.items.map((item) => ({ itemId: item.id, stillExpected: 0 })),
    complaintForBilledGoods,
  );
  const linked = order.items
    .map((item) => item.parts_reservation)
    .filter((r): r is NonNullable<typeof r> => r !== null);
  const changed = await releaseUndeliveredReservations(tx, tenantId, linked);

  await guardedStatusUpdate(bindStatusUpdateMany(tx.purchaseOrder), {
    id,
    tenantId,
    from: order.status,
    to: PurchaseOrderStatus.CANCELLED,
    extraWhere: { site_id: siteId },
    extraData: {
      cancelled_at: new Date(),
      cancel_reason: reason,
      ...(supplierAlreadyInformed ? {} : supplierOutdatedData(order)),
    },
    conflictMessage:
      'Purchase order status changed concurrently. Please refresh and try again.',
  });
  await recomputeLinkedRequisitions(tx, tenantId, changed);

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
  if (!updated) throw new NotFoundException('Purchase Order not found');
  return mapNestedCatalogItemsForHttp(updated);
}
