import { Prisma, WorkshopEstimateStatus } from '@prisma/client';
import {
  buildWorkshopEstimateLines,
  buildWorkshopEstimateTotals,
  collectEstimateSourceLines,
  type EstimatePricing,
} from './workshop-estimate-lines.helpers.js';
import { ORDER_LINES_SELECT } from './workshop-estimate-overrun-sync.js';
import { loadEstimatePricing } from './workshop-estimate-pricing.js';

/**
 * AUT-3894: the order against the limit the customer set at intake ("Bis € … ohne Rückfrage"), a gross amount of what
 * the customer pays.
 */
export type ApprovalLimitCheck = {
  limit_cents: number;
  current_gross: string;
  exceeded: boolean;
  /** The limit counts as the customer's approval: nothing was sent and the order is within it. */
  covers_approval: boolean;
  /** AUT-4588: `PAYER` when the limit is the one of the recorded payer approval. */
  source: 'INTAKE' | 'PAYER';
  /** Gross amount above the limit; "0.00" within it. */
  missing_gross: string;
};

export type ApprovalLimitVersion = {
  status: WorkshopEstimateStatus;
  sent_at?: Date | null;
  updatedAt?: Date;
  /** The latest decision first. */
  approvals?: { decided_at: Date }[];
};

export const UNSENT_ESTIMATE_STATUSES: ReadonlySet<WorkshopEstimateStatus> =
  new Set([WorkshopEstimateStatus.DRAFT, WorkshopEstimateStatus.SUPERSEDED]);

function wasSent(version: ApprovalLimitVersion): boolean {
  return (
    Boolean(version.sent_at) || !UNSENT_ESTIMATE_STATUSES.has(version.status)
  );
}

/**
 * AUT-4588: a KVA declined after the payer approval was entered takes that approval back. Without a time to compare,
 * the decline counts.
 */
function declinedSince(
  versions: ApprovalLimitVersion[],
  recordedAt: Date | null | undefined,
): boolean {
  return versions.some((version) => {
    if (version.status !== WorkshopEstimateStatus.DECLINED) return false;
    const declinedAt = version.approvals?.[0]?.decided_at ?? version.updatedAt;
    return !recordedAt || !declinedAt || declinedAt > recordedAt;
  });
}

/** AUT-4588: the limit of a recorded payer approval, or null. */
function payerLimitCents(order: {
  payer_approval_date?: Date | null;
  payer_approval_limit_cents?: number | null;
}): number | null {
  return order.payer_approval_date
    ? (order.payer_approval_limit_cents ?? null)
    : null;
}

type LimitOrder = {
  approval_limit_cents?: number | null;
  payer_approval_date?: Date | null;
  payer_approval_limit_cents?: number | null;
  payer_approval_recorded_at?: Date | null;
};

type LimitOrderLines = Prisma.WorkshopOrderGetPayload<{
  select: typeof ORDER_LINES_SELECT;
}>;

/**
 * Whether the version history lets a limit of the order count as approval, whatever the order costs. The payer's
 * approval holds until a later decline; the intake limit only while nothing was sent.
 */
export function limitCanCover(
  order: LimitOrder,
  versions: ApprovalLimitVersion[],
): boolean {
  if (payerLimitCents(order) !== null) {
    return !declinedSince(versions, order.payer_approval_recorded_at);
  }
  return (
    typeof order.approval_limit_cents === 'number' && !versions.some(wasSent)
  );
}

/** The order's current gross against one limit, from data already loaded. */
function compareWithLimit(
  order: LimitOrderLines,
  limitCents: number,
  pricing: EstimatePricing,
) {
  const lines = buildWorkshopEstimateLines(
    collectEstimateSourceLines(order.tasks),
    pricing,
  );
  const gross = buildWorkshopEstimateTotals(lines).total_gross;
  const over = new Prisma.Decimal(gross).minus(
    new Prisma.Decimal(limitCents).div(100),
  );
  return { gross, over, exceeded: over.gt(0) };
}

/**
 * AUT-3875: `covers_approval` of a never approved order without a read of its own, so a list evaluates many
 * orders with one order query and one pricing load.
 */
export function limitCoversApproval(
  order: LimitOrder & LimitOrderLines,
  versions: ApprovalLimitVersion[],
  pricing: EstimatePricing,
): boolean {
  const limitCents = payerLimitCents(order) ?? order.approval_limit_cents;
  return (
    typeof limitCents === 'number' &&
    limitCanCover(order, versions) &&
    !compareWithLimit(order, limitCents, pricing).exceeded
  );
}

/**
 * Null without a limit, and once a cost estimate was approved: that approval goes before the intake limit.
 * A recorded payer approval with a limit goes before both (AUT-4588).
 */
export async function loadApprovalLimitCheck(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    siteId: string;
    orderId: string;
    versions: ApprovalLimitVersion[];
  },
): Promise<ApprovalLimitCheck | null> {
  const { tenantId, siteId, orderId, versions } = params;
  const approved = versions.some(
    (v) => v.status === WorkshopEstimateStatus.APPROVED,
  );
  const order = await tx.workshopOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    select: {
      approval_limit_cents: true,
      payer_approval_date: true,
      payer_approval_limit_cents: true,
      payer_approval_recorded_at: true,
      ...ORDER_LINES_SELECT,
    },
  });
  if (!order) return null;
  const payerLimit = payerLimitCents(order);
  const limitCents =
    payerLimit ?? (approved ? null : order.approval_limit_cents);
  if (typeof limitCents !== 'number') return null;

  const { gross, over, exceeded } = compareWithLimit(
    order,
    limitCents,
    await loadEstimatePricing(tx, tenantId, siteId),
  );
  return {
    limit_cents: limitCents,
    current_gross: gross,
    exceeded,
    covers_approval: !exceeded && limitCanCover(order, versions),
    source: payerLimit !== null ? 'PAYER' : 'INTAKE',
    missing_gross: exceeded ? over.toFixed(2) : '0.00',
  };
}

/** `approvalLimitCheck` of the order detail response. */
export async function loadOrderApprovalLimitCheck(
  tx: Prisma.TransactionClient,
  tenantId: string,
  order: {
    id: string;
    site_id?: string | null;
    approval_limit_cents?: number | null;
    payer_approval_date?: Date | null;
    payer_approval_limit_cents?: number | null;
  },
): Promise<ApprovalLimitCheck | null> {
  const hasLimit =
    typeof order.approval_limit_cents === 'number' ||
    payerLimitCents(order) !== null;
  if (!hasLimit || !order.site_id) {
    return null;
  }
  const estimate = await tx.workshopEstimate.findFirst({
    where: { tenant_id: tenantId, workshop_order_id: order.id },
    select: {
      versions: {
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
  return loadApprovalLimitCheck(tx, {
    tenantId,
    siteId: order.site_id,
    orderId: order.id,
    versions: estimate?.versions ?? [],
  });
}
