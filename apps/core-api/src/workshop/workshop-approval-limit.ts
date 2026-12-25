import { Prisma, WorkshopEstimateStatus } from '@prisma/client';
import {
  buildWorkshopEstimateLines,
  buildWorkshopEstimateTotals,
  collectEstimateSourceLines,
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
};

export type ApprovalLimitVersion = {
  status: WorkshopEstimateStatus;
  sent_at?: Date | null;
};

const UNSENT_STATUSES: ReadonlySet<WorkshopEstimateStatus> = new Set([
  WorkshopEstimateStatus.DRAFT,
  WorkshopEstimateStatus.SUPERSEDED,
]);

function wasSent(version: ApprovalLimitVersion): boolean {
  return Boolean(version.sent_at) || !UNSENT_STATUSES.has(version.status);
}

/** Null without a limit, and once a cost estimate was approved: that approval goes before the limit. */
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
  if (versions.some((v) => v.status === WorkshopEstimateStatus.APPROVED)) {
    return null;
  }
  const order = await tx.workshopOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    select: {
      approval_limit_cents: true,
      ...ORDER_LINES_SELECT,
    },
  });
  if (typeof order?.approval_limit_cents !== 'number') return null;

  const lines = buildWorkshopEstimateLines(
    collectEstimateSourceLines(order.tasks),
    await loadEstimatePricing(tx, tenantId, siteId),
  );
  const gross = buildWorkshopEstimateTotals(lines).total_gross;
  const exceeded = new Prisma.Decimal(gross)
    .mul(100)
    .gt(order.approval_limit_cents);
  return {
    limit_cents: order.approval_limit_cents,
    current_gross: gross,
    exceeded,
    covers_approval: !exceeded && !versions.some(wasSent),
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
  },
): Promise<ApprovalLimitCheck | null> {
  if (typeof order.approval_limit_cents !== 'number' || !order.site_id) {
    return null;
  }
  const estimate = await tx.workshopEstimate.findFirst({
    where: { tenant_id: tenantId, workshop_order_id: order.id },
    select: { versions: { select: { status: true, sent_at: true } } },
  });
  return loadApprovalLimitCheck(tx, {
    tenantId,
    siteId: order.site_id,
    orderId: order.id,
    versions: estimate?.versions ?? [],
  });
}
