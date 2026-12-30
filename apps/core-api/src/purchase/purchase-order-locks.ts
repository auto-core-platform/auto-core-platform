import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  lockPartsReservations,
  lockPurchaseOrderHeader,
  lockPurchaseOrderItems,
} from './purchase-lock.helpers.js';

/**
 * Locks a purchase order for a change: the reservation slices on its lines, the header, the lines. A receipt and the
 * cancellation of a job hold the slices before they lock the header, so a header taken first can deadlock with them.
 * A caller that also locks the site takes it before this.
 *
 * Nothing read before this call is safe to act on: load and check the order afterwards. New lines and new links to a
 * slice wait for the header, so the locked set is complete once the header is held.
 */
export async function lockPurchaseOrderForChange(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
  /** Only these lines and their slices; all lines of the order when omitted. */
  itemIds?: readonly string[],
): Promise<void> {
  const loadItems = () =>
    tx.purchaseOrderItem.findMany({
      where: {
        tenant_id: tenantId,
        purchase_order_id: orderId,
        ...(itemIds ? { id: { in: [...itemIds] } } : {}),
      },
      select: { id: true, parts_reservation: { select: { id: true } } },
    });
  const sliceIds = (items: Awaited<ReturnType<typeof loadItems>>) =>
    items.flatMap((item) => item.parts_reservation?.id ?? []);

  const locked = new Set(sliceIds(await loadItems()));
  await lockPartsReservations(tx, tenantId, [...locked]);
  await lockPurchaseOrderHeader(tx, tenantId, orderId);

  const items = await loadItems();
  // Linked while this waited. Locking it now would be the wrong order.
  if (sliceIds(items).some((id) => !locked.has(id))) {
    throw new ConflictException(
      'Purchase order lines changed concurrently. Please refresh and try again.',
    );
  }
  await lockPurchaseOrderItems(
    tx,
    tenantId,
    items.map((item) => item.id),
  );
}
