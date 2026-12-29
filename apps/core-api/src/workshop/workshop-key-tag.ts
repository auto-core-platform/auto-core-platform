import type { Prisma } from '@prisma/client';
import { lockWorkshopOrderForUpdate } from './workshop-check-in-lock.helpers.js';

export const KEY_TAG_MAX_LENGTH = 20;

/**
 * AUT-4041: a changed tag in the Annahme draft goes to the order at once, so the key is found before anyone signs.
 * An unchanged one is left alone: every draft save resends it and must not undo a change made on the order.
 * Call before the draft is written; the order lock comes first, as in the order update.
 */
export async function syncKeyTagToOrder(
  tx: Prisma.TransactionClient,
  scope: { tenantId: string; siteId: string; orderId: string },
  next: string | undefined,
): Promise<void> {
  if (next === undefined) return;
  const { tenantId, siteId, orderId } = scope;
  await lockWorkshopOrderForUpdate(tx, tenantId, orderId);
  const draft = await tx.workshopCheckIn.findFirst({
    where: { tenant_id: tenantId, workshop_order_id: orderId },
    select: { key_tag: true },
  });
  if (!draft || draft.key_tag === next.trim()) return;
  await tx.workshopOrder.updateMany({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    data: { key_tag: next.trim() || null },
  });
}
