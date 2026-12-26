import type { Prisma } from '@prisma/client';
import { executeCancelPurchaseOrder } from '../purchase-order-cancel.helpers.js';
import { releaseUndeliveredReservations } from '../purchase-order-cancel-reservations.js';
import {
  executeDeleteItemFromPurchaseOrder,
  recomputeLinkedRequisitions,
  syncPurchaseOrderStatusAndFetch,
} from '../purchase-order-mutation.helpers.js';
import type { CancellationItem, Scope } from './part-cancellation.loader.js';

const CANCEL_REASON = 'Cancellation confirmed by the supplier';

/** The confirmed, open quantity leaves the order, so it is no longer expected. What arrived stays. */
export async function removeOpenQuantity(
  tx: Prisma.TransactionClient,
  scope: Scope,
  item: CancellationItem,
): Promise<void> {
  const { tenantId, siteId } = scope;
  const orderId = item.purchase_order_id;
  // A line with a receipt, also a reversed one, is never deleted.
  if (item.quantity_received.eq(0) && item._count.receipt_lines === 0) {
    const count = await tx.purchaseOrderItem.count({
      where: { tenant_id: tenantId, purchase_order_id: orderId },
    });
    if (count > 1) {
      await executeDeleteItemFromPurchaseOrder(
        tx,
        orderId,
        item.id,
        tenantId,
        siteId,
      );
    } else {
      await executeCancelPurchaseOrder(
        tx,
        orderId,
        tenantId,
        siteId,
        CANCEL_REASON,
      );
    }
    return;
  }
  const slices = item.parts_reservation ? [item.parts_reservation] : [];
  const changed = await releaseUndeliveredReservations(tx, tenantId, slices);
  await tx.purchaseOrderItem.updateMany({
    where: { id: item.id, tenant_id: tenantId },
    data: { quantity: item.quantity_received },
  });
  await syncPurchaseOrderStatusAndFetch(
    tx,
    { orderId, tenantId, siteId },
    item.purchase_order.status,
  );
  await recomputeLinkedRequisitions(tx, tenantId, changed);
}
