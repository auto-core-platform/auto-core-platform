import type { Prisma } from '@prisma/client';
import { complainAboutCancelledGoods } from '../purchase-billed-goods.cancel.js';
import { executeCancelPurchaseOrder } from '../purchase-order-cancel.helpers.js';
import { releaseUndeliveredReservations } from '../purchase-order-cancel-reservations.js';
import {
  executeDeleteItemFromPurchaseOrder,
  recomputeLinkedRequisitions,
  syncPurchaseOrderStatusAndFetch,
} from '../purchase-order-mutation.helpers.js';
import { settleSupplierLines } from '../purchase-order-supplier-change.js';
import { unlinkReleasedSlices } from './part-cancellation.draft-lines.js';
import type { CancellationItem, Scope } from './part-cancellation.loader.js';

const CANCEL_REASON = 'Cancellation confirmed by the supplier';

function releaseSlice(
  tx: Prisma.TransactionClient,
  tenantId: string,
  item: CancellationItem,
) {
  const slices = item.parts_reservation ? [item.parts_reservation] : [];
  return releaseUndeliveredReservations(tx, tenantId, slices);
}

/** The confirmed, open quantity leaves the order, so it is no longer expected. What arrived stays. */
export async function removeOpenQuantity(
  tx: Prisma.TransactionClient,
  scope: Scope,
  item: CancellationItem,
  /** AUT-4594: billed goods that will not come need the complaint. */
  complaintForBilledGoods: boolean,
): Promise<void> {
  const { tenantId, siteId } = scope;
  const orderId = item.purchase_order_id;
  // A line with a receipt, also a reversed one, is never deleted.
  if (item.quantity_received.eq(0) && item._count.receipt_lines === 0) {
    const count = await tx.purchaseOrderItem.count({
      where: { tenant_id: tenantId, purchase_order_id: orderId },
    });
    if (count > 1) {
      // A sent order keeps a line while a reservation hangs on it: release and unlink it first.
      const released = await releaseSlice(tx, tenantId, item);
      await unlinkReleasedSlices(tx, tenantId, item.id);
      await recomputeLinkedRequisitions(tx, tenantId, released);
      await executeDeleteItemFromPurchaseOrder(
        tx,
        orderId,
        item.id,
        tenantId,
        siteId,
        complaintForBilledGoods,
        { supplierAlreadyInformed: true },
      );
    } else {
      await executeCancelPurchaseOrder(
        tx,
        orderId,
        tenantId,
        siteId,
        CANCEL_REASON,
        complaintForBilledGoods,
        { supplierAlreadyInformed: true },
      );
    }
    // AUT-3294: the supplier confirmed it, so no later change notice names this line's removal.
    await settleSupplierLines(tx, orderId, [item.id]);
    return;
  }
  await complainAboutCancelledGoods(
    tx,
    tenantId,
    [{ itemId: item.id, stillExpected: 0 }],
    complaintForBilledGoods,
  );
  const changed = await releaseSlice(tx, tenantId, item);
  await tx.purchaseOrderItem.updateMany({
    where: { id: item.id, tenant_id: tenantId },
    data: { quantity: item.quantity_received },
  });
  await settleSupplierLines(tx, orderId, [item.id]);
  await syncPurchaseOrderStatusAndFetch(
    tx,
    { orderId, tenantId, siteId },
    item.purchase_order.status,
  );
  await recomputeLinkedRequisitions(tx, tenantId, changed);
}
