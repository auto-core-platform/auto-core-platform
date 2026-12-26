import {
  PartsReservationStatus,
  PurchaseOrderStatus,
  type Prisma,
} from '@prisma/client';
import {
  executeDeleteItemFromPurchaseOrder,
  executeRemovePurchaseOrder,
} from '../purchase-order-mutation.helpers.js';

/** A released reservation still names its line; unlinked, it does not block the removal of the line. */
export async function unlinkReleasedSlices(
  tx: Prisma.TransactionClient,
  tenantId: string,
  itemId: string,
): Promise<void> {
  await tx.partsReservation.updateMany({
    where: {
      tenant_id: tenantId,
      purchase_order_item_id: itemId,
      status: PartsReservationStatus.CANCELLED,
    },
    data: { purchase_order_item_id: null },
  });
}

/** Takes one line off a draft the supplier never saw; the last line takes the draft with it. */
export async function removeDraftLine(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  line: { id: string; orderId: string },
): Promise<void> {
  await unlinkReleasedSlices(tx, tenantId, line.id);
  const count = await tx.purchaseOrderItem.count({
    where: { tenant_id: tenantId, purchase_order_id: line.orderId },
  });
  if (count > 1) {
    await executeDeleteItemFromPurchaseOrder(
      tx,
      line.orderId,
      line.id,
      tenantId,
      siteId,
    );
    return;
  }
  await executeRemovePurchaseOrder(tx, line.orderId, tenantId, siteId);
}

/**
 * AUT-4593: a job was cancelled or a part line removed. Lines of never sent drafts that waited for it are removed
 * without a message; sent lines stay and show up in the parts department's list.
 */
export async function dropDetachedDraftLines(
  tx: Prisma.TransactionClient,
  tenantId: string,
  lineItemWhere: Prisma.WorkshopTaskLineItemWhereInput,
): Promise<void> {
  const slices = await tx.partsReservation.findMany({
    where: {
      tenant_id: tenantId,
      status: PartsReservationStatus.CANCELLED,
      detached_at: { not: null },
      workshop_task_line_item: lineItemWhere,
      purchase_order_item: {
        quantity_received: 0,
        purchase_order: {
          status: PurchaseOrderStatus.DRAFT,
          sent_at: null,
          order_uploads: { none: {} },
        },
      },
    },
    select: {
      purchase_order_item: {
        select: {
          id: true,
          purchase_order: { select: { id: true, site_id: true } },
        },
      },
    },
  });
  for (const slice of slices) {
    const item = slice.purchase_order_item;
    if (!item?.purchase_order.site_id) continue;
    await removeDraftLine(tx, tenantId, item.purchase_order.site_id, {
      id: item.id,
      orderId: item.purchase_order.id,
    });
  }
}
