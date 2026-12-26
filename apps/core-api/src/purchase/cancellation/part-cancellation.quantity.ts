import { PartsReservationStatus, type Prisma } from '@prisma/client';
import { executeCancelPurchaseOrder } from '../purchase-order-cancel.helpers.js';
import { releaseUndeliveredReservations } from '../purchase-order-cancel-reservations.js';
import {
  executeDeleteItemFromPurchaseOrder,
  executeRemovePurchaseOrder,
  recomputeLinkedRequisitions,
  syncPurchaseOrderStatusAndFetch,
} from '../purchase-order-mutation.helpers.js';
import type {
  CancellationLineRow,
  CancellationScope,
} from './part-cancellation.loader.js';
import { wasSent } from './part-cancellation.rules.js';

const CANCEL_REASON = 'Cancellation confirmed by the supplier';

/**
 * Takes the open quantity of a line off the order, so it is no longer expected: the line shrinks to what arrived,
 * a line without receipt goes, and the order goes with its last line. Delivered quantities stay.
 */
export async function removeOpenQuantity(
  tx: Prisma.TransactionClient,
  scope: CancellationScope,
  line: CancellationLineRow,
): Promise<void> {
  const { tenantId, siteId } = scope;
  const order = line.purchase_order;
  if (line.quantity_received.eq(0)) {
    const lines = await tx.purchaseOrderItem.count({
      where: { tenant_id: tenantId, purchase_order_id: order.id },
    });
    if (lines > 1) {
      await executeDeleteItemFromPurchaseOrder(
        tx,
        order.id,
        line.id,
        tenantId,
        siteId,
      );
    } else if (!wasSent(order)) {
      await unlinkReleasedSlice(tx, tenantId, line);
      await executeRemovePurchaseOrder(tx, order.id, tenantId, siteId);
    } else {
      await executeCancelPurchaseOrder(
        tx,
        order.id,
        tenantId,
        siteId,
        CANCEL_REASON,
      );
    }
    return;
  }
  const slices = line.parts_reservation ? [line.parts_reservation] : [];
  const changed = await releaseUndeliveredReservations(tx, tenantId, slices);
  await tx.purchaseOrderItem.updateMany({
    where: {
      id: line.id,
      tenant_id: tenantId,
      quantity_received: line.quantity_received,
    },
    data: { quantity: line.quantity_received },
  });
  await syncPurchaseOrderStatusAndFetch(
    tx,
    { orderId: order.id, tenantId, siteId },
    order.status,
  );
  await recomputeLinkedRequisitions(tx, tenantId, changed);
}

/** A slice the job already gave up only remembers the link; a removed order must not try to cancel it again. */
async function unlinkReleasedSlice(
  tx: Prisma.TransactionClient,
  tenantId: string,
  line: CancellationLineRow,
): Promise<void> {
  if (line.parts_reservation?.status !== PartsReservationStatus.CANCELLED) {
    return;
  }
  await tx.partsReservation.updateMany({
    where: { id: line.parts_reservation.id, tenant_id: tenantId },
    data: { purchase_order_item_id: null },
  });
}
