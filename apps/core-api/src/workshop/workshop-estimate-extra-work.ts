import { ConflictException } from '@nestjs/common';
import {
  EstimateCustomerReaction,
  Prisma,
  WorkshopEstimateStatus,
} from '@prisma/client';
import { loadEstimatePricing } from './workshop-estimate-pricing.js';
import {
  buildCurrentEstimateForBaseline,
  collectEstimateSourceLines,
  type WorkshopEstimateLine,
} from './workshop-estimate-lines.helpers.js';
import { computeWorkshopEstimateOverrun } from './workshop-estimate-overrun.helpers.js';
import {
  ORDER_LINES_SELECT,
  readOverrunThresholdPct,
} from './workshop-estimate-overrun-sync.js';
import { approvedSnapshot } from './workshop-estimate-selection.js';
import type { WorkshopEstimateSnapshot } from './workshop-estimate-snapshot.js';
import { WORKSHOP_TASK_ORDER } from './workshop-line-item-order.js';

export const EXTRA_WORK_UNCONFIRMED_CODE =
  'WORKSHOP_ESTIMATE_EXTRA_WORK_UNCONFIRMED';
export const EXTRA_WORK_AUDIT_SOURCE =
  'workshop-estimate-extra-work-resolution';

/** The order lines with their cost bearers, so warranty and internal work never counts as extra work. */
const EXTRA_WORK_ORDER_SELECT = {
  tasks: {
    orderBy: WORKSHOP_TASK_ORDER,
    select: {
      id: true,
      cost_bearer: true,
      line_items: {
        orderBy: ORDER_LINES_SELECT.tasks.select.line_items.orderBy,
        select: {
          ...ORDER_LINES_SELECT.tasks.select.line_items.select,
          catalog_item_id: true,
          standard_fee_id: true,
        },
      },
    },
  },
} satisfies Prisma.WorkshopOrderSelect;

export type ExtraWorkVersion = {
  id: string;
  version: number;
  status: WorkshopEstimateStatus;
  updatedAt: Date;
  approvals: Array<{ decided_at: Date }>;
};

export type ExtraWorkState = {
  estimateNumber: string;
  baselineVersionId: string;
  snapshot: WorkshopEstimateSnapshot;
  order: Prisma.WorkshopOrderGetPayload<{
    select: typeof EXTRA_WORK_ORDER_SELECT;
  }>;
  currentLines: WorkshopEstimateLine[];
  approvedGross: string;
  currentGross: string;
  /** Set while the newest decided version is declined. */
  declined: { version: number; decidedAt: Date } | null;
  newLineCount: number;
  overThreshold: boolean;
  /** Identifies the billed lines, so a recorded answer stops counting once they change. */
  lineFingerprint: string;
};

export type ExtraWorkParams = {
  tenantId: string;
  siteId: string;
  orderId: string;
  estimateNumber: string;
  /** Newest version first. */
  versions: ExtraWorkVersion[];
};

function declinedState(
  versions: ExtraWorkVersion[],
): ExtraWorkState['declined'] {
  const decided = versions.find(
    (version) =>
      version.status === WorkshopEstimateStatus.APPROVED ||
      version.status === WorkshopEstimateStatus.DECLINED,
  );
  if (decided?.status !== WorkshopEstimateStatus.DECLINED) return null;
  return {
    version: decided.version,
    decidedAt: decided.approvals[0]?.decided_at ?? decided.updatedAt,
  };
}

/** The one rate every line had when answers were first recorded, before lines got their own (AUT-4368). */
const PRE_LINE_RATE = '20.00';

function fingerprintOf(lines: WorkshopEstimateLine[]): string {
  return lines
    .map((line) =>
      [
        line.source_line_id,
        line.quantity,
        line.unit_price,
        line.gross_unit_price ?? '',
        ...(line.discount_percent ? [`-${line.discount_percent}%`] : []),
        ...(!line.discount_percent && line.discount_net
          ? [`-${line.discount_net}EUR`]
          : []),
        // Left out at the default rate, so answers recorded before line rates keep counting.
        ...(line.tax_rate === PRE_LINE_RATE ? [] : [line.tax_rate]),
      ].join(':'),
    )
    .sort()
    .join('|');
}

/** The order now against its latest approved version; null when nothing was approved with a snapshot. */
export async function loadExtraWorkState(
  tx: Prisma.TransactionClient,
  params: ExtraWorkParams,
): Promise<ExtraWorkState | null> {
  const { tenantId, siteId, orderId, versions } = params;
  const approved = versions.find(
    (version) => version.status === WorkshopEstimateStatus.APPROVED,
  );
  if (!approved) return null;
  const baseline = await tx.workshopEstimateVersion.findFirst({
    where: { id: approved.id, tenant_id: tenantId },
    select: { snapshot: true, declined_task_ids: true },
  });
  const order = await tx.workshopOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    select: EXTRA_WORK_ORDER_SELECT,
  });
  if (!baseline?.snapshot || !order) return null;

  const snapshot = approvedSnapshot(
    baseline.snapshot as unknown as WorkshopEstimateSnapshot,
    baseline.declined_task_ids,
  );
  const current = buildCurrentEstimateForBaseline(
    collectEstimateSourceLines(order.tasks),
    snapshot,
    await loadEstimatePricing(tx, tenantId, siteId),
  );
  const warning = computeWorkshopEstimateOverrun({
    approved: {
      total_gross: snapshot.totals.total_gross,
      lines: snapshot.lines,
    },
    currentLines: current.lines,
    currentTotalGross: current.totalGross,
    thresholdPct: await readOverrunThresholdPct(tx, tenantId),
  });
  return {
    estimateNumber: params.estimateNumber,
    baselineVersionId: approved.id,
    snapshot,
    order,
    currentLines: current.lines,
    approvedGross: snapshot.totals.total_gross,
    currentGross: current.totalGross,
    declined: declinedState(versions),
    newLineCount: warning?.new_line_count ?? 0,
    overThreshold: warning?.total_over_threshold ?? false,
    lineFingerprint: fingerprintOf(current.lines),
  };
}

/** The customer agreed to exactly this total, after the latest decline (AUT-355 notice). */
async function agreedByNotice(
  tx: Prisma.TransactionClient,
  tenantId: string,
  state: ExtraWorkState,
): Promise<boolean> {
  const notice = await tx.workshopEstimateOverrun.findFirst({
    where: {
      tenant_id: tenantId,
      workshop_estimate_version_id: state.baselineVersionId,
      customer_reaction: EstimateCustomerReaction.AGREED,
    },
    select: { notified_at: true, notified_amount_gross: true },
  });
  if (!notice?.notified_at || !notice.notified_amount_gross) return false;
  if (!notice.notified_amount_gross.equals(state.currentGross)) return false;
  return !state.declined || notice.notified_at > state.declined.decidedAt;
}

/** One of the two ways of the dialog was already chosen for the lines as they are now. */
async function resolvedBefore(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
  state: ExtraWorkState,
): Promise<boolean> {
  const entry = await tx.auditLog.findFirst({
    where: {
      tenant_id: tenantId,
      entity_type: 'WorkshopOrder',
      entity_id: orderId,
      source: EXTRA_WORK_AUDIT_SOURCE,
    },
    orderBy: { occurred_at: 'desc' },
    select: { after: true },
  });
  const after = entry?.after as {
    line_fingerprint?: string;
    declined_version?: number | null;
  } | null;
  return (
    after?.line_fingerprint === state.lineFingerprint &&
    after.declined_version === (state.declined?.version ?? null)
  );
}

export function extraWorkConflict(state: ExtraWorkState): ConflictException {
  return new ConflictException({
    code: EXTRA_WORK_UNCONFIRMED_CODE,
    message:
      'The order contains declined or unconfirmed extra work. Limit it to the approved amount or record the consent of the customer.',
    estimateNumber: state.estimateNumber,
    approvedGross: state.approvedGross,
    currentGross: state.currentGross,
    declined: state.declined ? 'true' : 'false',
  });
}

/**
 * AUT-3871: completing and invoicing stop (409) while the latest decided version is declined, the order has work the
 * approval did not contain, or it is at the threshold, unless the customer agreed or the order was limited.
 */
export async function assertExtraWorkConfirmed(
  tx: Prisma.TransactionClient,
  params: ExtraWorkParams,
): Promise<void> {
  const state = await loadExtraWorkState(tx, params);
  if (!state) return;
  if (!state.declined && state.newLineCount === 0 && !state.overThreshold) {
    return;
  }
  if (await agreedByNotice(tx, params.tenantId, state)) return;
  if (await resolvedBefore(tx, params.tenantId, params.orderId, state)) return;
  throw extraWorkConflict(state);
}
