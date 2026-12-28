import { Prisma, WorkshopEstimateStatus } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  limitCanCover,
  limitCoversApproval,
} from './workshop-approval-limit.js';
import { ORDER_LINES_SELECT } from './workshop-estimate-overrun-sync.js';
import { loadEstimatePricing } from './workshop-estimate-pricing.js';
import { PICK_WRITE_ORDER_STATUSES } from './workshop-pick-window.js';

/**
 * AUT-3875: how the estimate (KVA) restricts picking. `WAITING` may be picked with a hint, `DECLINED` may not.
 * No entry: no estimate, a version was approved, or an approval limit covers the order.
 */
export type PickApproval = 'WAITING' | 'DECLINED';

const LIMIT_SELECT = {
  approval_limit_cents: true,
  payer_approval_date: true,
  payer_approval_limit_cents: true,
  payer_approval_recorded_at: true,
} as const satisfies Prisma.WorkshopOrderSelect;

/** Live orders only (or the one asked for). The number of reads does not grow with the number of orders. */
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
      workshop_order: { select: LIMIT_SELECT },
      versions: {
        orderBy: { version: 'desc' },
        select: {
          status: true,
          sent_at: true,
          updatedAt: true,
          approvals: {
            where: { revoked_at: null },
            orderBy: { decided_at: 'desc' },
            take: 1,
            select: { decided_at: true },
          },
        },
      },
    },
  });
  const covered = await findCoveredByLimit(db, tenantId, siteId, estimates);
  const approvals = new Map<string, PickApproval>();
  for (const estimate of estimates) {
    const latest = estimate.versions[0];
    if (!latest || covered.has(estimate.workshop_order_id)) continue;
    approvals.set(
      estimate.workshop_order_id,
      latest.status === WorkshopEstimateStatus.DECLINED
        ? 'DECLINED'
        : 'WAITING',
    );
  }
  return approvals;
}

type LimitCandidate = {
  workshop_order_id: string;
  workshop_order: Prisma.WorkshopOrderGetPayload<{
    select: typeof LIMIT_SELECT;
  }>;
  versions: Parameters<typeof limitCanCover>[1];
};

/** Orders whose approval limit counts as approval: one read of their lines and one of the site's pricing. */
async function findCoveredByLimit(
  db: PrismaService | Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  estimates: LimitCandidate[],
): Promise<Set<string>> {
  const candidates = new Map(
    estimates
      .filter((e) => limitCanCover(e.workshop_order, e.versions))
      .map((e) => [e.workshop_order_id, e]),
  );
  if (candidates.size === 0) return new Set();
  const [orders, pricing] = await Promise.all([
    db.workshopOrder.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        id: { in: [...candidates.keys()] },
      },
      select: { id: true, ...ORDER_LINES_SELECT },
    }),
    loadEstimatePricing(db, tenantId, siteId),
  ]);
  return new Set(
    orders.flatMap((order) => {
      const estimate = candidates.get(order.id);
      return estimate &&
        limitCoversApproval(
          { ...estimate.workshop_order, ...order },
          estimate.versions,
          pricing,
        )
        ? [order.id]
        : [];
    }),
  );
}
