import { Prisma, WorkshopEstimateStatus } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { loadApprovalLimitCheck } from './workshop-approval-limit.js';
import { PICK_WRITE_ORDER_STATUSES } from './workshop-pick-window.js';

/**
 * AUT-3875: how the estimate (KVA) restricts picking. `WAITING` may be picked with a hint, `DECLINED` may not.
 * No entry: no estimate, a version was approved, or an approval limit covers the order.
 */
export type PickApproval = 'WAITING' | 'DECLINED';

/** Live orders only (or the one asked for), in one read; only orders with a limit need a second look. */
export async function loadPickApprovals(
  db: PrismaService | Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  orderId?: string,
): Promise<Map<string, PickApproval>> {
  const estimates = await db.workshopEstimate.findMany({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      workshop_order_id: orderId,
      workshop_order: { status: { in: PICK_WRITE_ORDER_STATUSES } },
      versions: {
        none: { tenant_id: tenantId, status: WorkshopEstimateStatus.APPROVED },
      },
    },
    select: {
      workshop_order_id: true,
      workshop_order: {
        select: { approval_limit_cents: true, payer_approval_date: true },
      },
      versions: {
        orderBy: { version: 'desc' },
        select: {
          status: true,
          sent_at: true,
          updatedAt: true,
          approvals: {
            orderBy: { decided_at: 'desc' },
            take: 1,
            select: { decided_at: true },
          },
        },
      },
    },
  });
  const approvals = new Map<string, PickApproval>();
  for (const estimate of estimates) {
    const latest = estimate.versions[0];
    if (!latest) continue;
    const { approval_limit_cents, payer_approval_date } =
      estimate.workshop_order;
    if (approval_limit_cents !== null || payer_approval_date !== null) {
      const limit = await loadApprovalLimitCheck(db, {
        tenantId,
        siteId,
        orderId: estimate.workshop_order_id,
        versions: estimate.versions,
      });
      if (limit?.covers_approval) continue;
    }
    approvals.set(
      estimate.workshop_order_id,
      latest.status === WorkshopEstimateStatus.DECLINED
        ? 'DECLINED'
        : 'WAITING',
    );
  }
  return approvals;
}
