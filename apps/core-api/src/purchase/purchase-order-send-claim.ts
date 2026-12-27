import { PurchaseOrderStatus } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';

/** A reservation older than this is from a request that died, so the order can be sent again. */
export const PURCHASE_ORDER_SEND_CLAIM_TTL_MS = 10 * 60 * 1000;

export interface PurchaseOrderSendClaim {
  id: string;
  tenantId: string;
  siteId: string;
  startedAt: Date;
  /** Status the order must still have; a re-send reserves a sent or cancelled order (AUT-3294). */
  status?: PurchaseOrderStatus;
  /** The reservation of the first send stays on the order; one from before this time is done. */
  sentAt?: Date | null;
}

/** Reserves the dispatch of an order in one statement; `null` when another request holds it. */
export async function claimPurchaseOrderSend(
  prisma: PrismaService,
  order: Omit<PurchaseOrderSendClaim, 'startedAt'>,
): Promise<PurchaseOrderSendClaim | null> {
  const startedAt = new Date();
  const staleBefore = new Date(
    startedAt.getTime() - PURCHASE_ORDER_SEND_CLAIM_TTL_MS,
  );
  const { count } = await prisma.purchaseOrder.updateMany({
    where: {
      id: order.id,
      tenant_id: order.tenantId,
      site_id: order.siteId,
      status: order.status ?? PurchaseOrderStatus.DRAFT,
      OR: [
        { send_started_at: null },
        { send_started_at: { lt: staleBefore } },
        ...(order.sentAt ? [{ send_started_at: { lte: order.sentAt } }] : []),
      ],
    },
    data: { send_started_at: startedAt },
  });
  return count === 1 ? { ...order, startedAt } : null;
}

/** Frees the own reservation only, never one a later request has taken over. */
export async function releasePurchaseOrderSend(
  prisma: PrismaService,
  claim: PurchaseOrderSendClaim,
): Promise<void> {
  await prisma.purchaseOrder.updateMany({
    where: {
      id: claim.id,
      tenant_id: claim.tenantId,
      site_id: claim.siteId,
      send_started_at: claim.startedAt,
    },
    data: { send_started_at: null },
  });
}
