import {
  hasStandardFees,
  syncStandardFees,
  type StandardFeeScope,
} from '../standard-fee/standard-fee.sync.js';
import { lockTasksForStandardFees } from './workshop-order-tasks-lock.js';
import {
  needsPayerLaborRates,
  syncPayerLaborRates,
} from './workshop-payer-prices.js';
import type { EstimatePricing } from './workshop-estimate-lines.helpers.js';
import { loadEstimatePricing } from './workshop-estimate-pricing.js';
import { Logger } from '@nestjs/common';
import {
  AuditActorType,
  AuditLogAction,
  Prisma,
  WorkshopEstimateStatus,
} from '@prisma/client';
import type { SiteContextService } from '../common/services/site-context.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { WorkshopEstimateOverrunWarning } from './workshop-estimate-overrun.helpers.js';
import { isOverrunOpen } from './workshop-estimate-overrun-tracking.helpers.js';
import {
  computeWorkshopEstimateOverrun,
  DEFAULT_OVERRUN_THRESHOLD_PCT,
} from './workshop-estimate-overrun.helpers.js';
import {
  buildCurrentEstimateForBaseline,
  collectEstimateSourceLines,
} from './workshop-estimate-lines.helpers.js';
import { approvedSnapshot } from './workshop-estimate-selection.js';
import type { WorkshopEstimateSnapshot } from './workshop-estimate-snapshot.js';
import {
  WORKSHOP_LINE_ITEM_ORDER,
  WORKSHOP_TASK_ORDER,
} from './workshop-line-item-order.js';

const logger = new Logger('WorkshopEstimateOverrunSync');

export const ORDER_LINES_SELECT = {
  tasks: {
    orderBy: WORKSHOP_TASK_ORDER,
    select: {
      id: true,
      cost_bearer: true,
      line_items: {
        orderBy: WORKSHOP_LINE_ITEM_ORDER,
        select: {
          id: true,
          type: true,
          item_no: true,
          description: true,
          quantity: true,
          is_fixed_price: true,
          unit_price: true,
          gross_unit_price: true,
          line_discount_type: true,
          line_discount_value: true,
          tax_rate: true,
          part_execution_status: true,
          package_version_id: true,
          cost_bearer: true,
          customer_share_pct: true,
        },
      },
    },
  },
} satisfies Prisma.WorkshopOrderSelect;

/**
 * Records an overrun as soon as a write changes the estimate lines of an order (AUT-355, ADR-0025 §1). The first
 * detection time is then the time the total went over, not the time someone next read the estimate.
 *
 * Best effort: the write has already committed, and every estimate read still detects the overrun. A failure here, the
 * active site included, is logged and never fails the caller's request. The order is read in the active site, the
 * scope the write ran in.
 */
export async function syncWorkshopEstimateOverrunAfterWrite(
  prisma: PrismaService,
  siteContext: Pick<SiteContextService, 'getSiteId'>,
  tenantId: string,
  workshopOrderId: string,
): Promise<void> {
  try {
    const siteId = await siteContext.getSiteId();
    const scope = { tenantId, siteId, orderId: workshopOrderId };
    await syncPayerLaborRatesBestEffort(prisma, scope);
    await syncStandardFeesBestEffort(prisma, scope);
    await detectOverrunForOrder(prisma, tenantId, siteId, workshopOrderId);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    logger.warn(
      `Overrun check skipped for order ${workshopOrderId} after a write: ${reason}`,
    );
  }
}

/** AUT-4749: the same writers get the payer's labor rate on new lines of warranty and goodwill tasks. */
async function syncPayerLaborRatesBestEffort(
  prisma: PrismaService,
  scope: StandardFeeScope,
): Promise<void> {
  try {
    if (!(await needsPayerLaborRates(prisma, scope))) return;
    await prisma.$transaction((tx) => syncPayerLaborRates(tx, scope));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    logger.warn(
      `Payer labor rates not updated for order ${scope.orderId}: ${reason}`,
    );
  }
}

/** AUT-4070: writers other than the line editor get their fee lines here, before the total is compared. */
async function syncStandardFeesBestEffort(
  prisma: PrismaService,
  scope: StandardFeeScope,
): Promise<void> {
  try {
    if (!(await hasStandardFees(prisma, scope.tenantId))) return;
    await prisma.$transaction(async (tx) => {
      await lockTasksForStandardFees(tx, scope);
      await syncStandardFees(tx, scope);
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    logger.warn(
      `Standard fees not updated for order ${scope.orderId}: ${reason}`,
    );
  }
}

async function detectOverrunForOrder(
  prisma: PrismaService,
  tenantId: string,
  siteId: string,
  workshopOrderId: string,
): Promise<void> {
  const baseline = await prisma.workshopEstimateVersion.findFirst({
    where: {
      tenant_id: tenantId,
      status: WorkshopEstimateStatus.APPROVED,
      estimate: { workshop_order_id: workshopOrderId },
    },
    orderBy: { version: 'desc' },
    select: { id: true, snapshot: true, declined_task_ids: true },
  });
  if (!baseline?.snapshot) {
    return;
  }
  const order = await prisma.workshopOrder.findFirst({
    where: { id: workshopOrderId, tenant_id: tenantId, site_id: siteId },
    select: ORDER_LINES_SELECT,
  });
  if (!order) {
    return;
  }
  await applyOverrunState(
    prisma,
    tenantId,
    {
      id: baseline.id,
      snapshot: baseline.snapshot,
      declined_task_ids: baseline.declined_task_ids,
    },
    order,
    await readOverrunThresholdPct(prisma, tenantId),
    await loadEstimatePricing(prisma, tenantId, siteId),
  );
}

/** The live overrun warning of an order against its approved baseline, and the gross total of the order now. */
export function evaluateOverrun(
  baseline: { snapshot: Prisma.JsonValue; declined_task_ids?: string[] },
  order: Prisma.WorkshopOrderGetPayload<{ select: typeof ORDER_LINES_SELECT }>,
  thresholdPct: string,
  pricing: EstimatePricing,
): {
  warning: WorkshopEstimateOverrunWarning | null;
  currentGross: Prisma.Decimal;
} {
  const snapshot = approvedSnapshot(
    baseline.snapshot as unknown as WorkshopEstimateSnapshot,
    baseline.declined_task_ids,
  );
  const { lines: currentLines, totalGross: currentTotalGross } =
    buildCurrentEstimateForBaseline(
      collectEstimateSourceLines(order.tasks),
      snapshot,
      pricing,
    );
  const warning = computeWorkshopEstimateOverrun({
    approved: {
      total_gross: snapshot.totals.total_gross,
      lines: snapshot.lines,
    },
    currentLines,
    currentTotalGross,
    thresholdPct,
  });
  return { warning, currentGross: new Prisma.Decimal(currentTotalGross) };
}

/**
 * Compares the order with the approved baseline: records the first detection and keeps the stored state in step
 * with the live warning.
 */
export async function applyOverrunState(
  prisma: PrismaService,
  tenantId: string,
  baseline: {
    id: string;
    snapshot: Prisma.JsonValue;
    declined_task_ids?: string[];
  },
  order: Prisma.WorkshopOrderGetPayload<{ select: typeof ORDER_LINES_SELECT }>,
  thresholdPct: string,
  pricing: EstimatePricing,
): Promise<void> {
  const { warning, currentGross } = evaluateOverrun(
    baseline,
    order,
    thresholdPct,
    pricing,
  );
  if (warning) {
    await recordFirstDetection(prisma, tenantId, baseline.id, warning);
  }
  await syncStoredState(prisma, tenantId, baseline.id, warning, currentGross);
}

/** The tenant's overrun threshold in percent, or the default. */
export async function readOverrunThresholdPct(
  prisma: Pick<PrismaService, 'financeSettings'>,
  tenantId: string,
): Promise<string> {
  const settings = await prisma.financeSettings.findFirst({
    where: { tenant_id: tenantId },
    select: { estimate_overrun_threshold_pct: true },
  });
  return (
    settings?.estimate_overrun_threshold_pct.toFixed(2) ??
    DEFAULT_OVERRUN_THRESHOLD_PCT
  );
}

/**
 * Keeps the stored state of the baseline in step with the order after every line write, from one read of the record:
 * the flags and the total of now (the estimates list filters on them, so they must say what the live warning says) and
 * the open marker (open while a live overrun is not settled with the customer). Only a changed value is written, so
 * an unchanged order adds no audit row.
 */
async function syncStoredState(
  prisma: PrismaService,
  tenantId: string,
  baselineVersionId: string,
  warning: WorkshopEstimateOverrunWarning | null,
  currentGross: Prisma.Decimal,
): Promise<void> {
  const row = await prisma.workshopEstimateOverrun.findFirst({
    where: {
      tenant_id: tenantId,
      workshop_estimate_version_id: baselineVersionId,
    },
    select: {
      id: true,
      total_over_threshold: true,
      new_work_lines: true,
      detected_total_gross: true,
      notified_at: true,
      notified_amount_gross: true,
      customer_reaction: true,
      is_open: true,
    },
  });
  if (!row) return;
  const totalOver = warning?.total_over_threshold ?? false;
  const newLines = warning?.new_work_lines ?? false;
  if (
    row.total_over_threshold !== totalOver ||
    row.new_work_lines !== newLines ||
    !row.detected_total_gross.equals(currentGross)
  ) {
    await prisma.workshopEstimateOverrun.updateMany({
      where: { id: row.id, tenant_id: tenantId },
      data: {
        total_over_threshold: totalOver,
        new_work_lines: newLines,
        detected_total_gross: currentGross,
      },
    });
  }
  const isOpen = isOverrunOpen(warning, row);
  if (row.is_open === isOpen) return;
  await prisma.workshopEstimateOverrun.updateMany({
    where: {
      tenant_id: tenantId,
      workshop_estimate_version_id: baselineVersionId,
      // Guarded by what was read, so a notice written meanwhile is not overwritten with a stale value.
      is_open: row.is_open,
      customer_reaction: row.customer_reaction,
    },
    data: { is_open: isOpen },
  });
}

/**
 * Writes the overrun record of an approved baseline the first time it is seen, with its audit row, in one
 * transaction. A second call for the same baseline writes nothing. The audit row is written as the system,
 * since detection follows a change or a read rather than a single advisor action.
 */
export async function recordFirstDetection(
  prisma: PrismaService,
  tenantId: string,
  baselineVersionId: string,
  warning: WorkshopEstimateOverrunWarning,
): Promise<void> {
  const detectedAt = new Date();
  await prisma.$transaction(async (tx) => {
    const created = await tx.workshopEstimateOverrun.createMany({
      data: [
        {
          tenant_id: tenantId,
          workshop_estimate_version_id: baselineVersionId,
          detected_at: detectedAt,
          approved_total_gross: new Prisma.Decimal(
            warning.approved_total_gross,
          ),
          detected_total_gross: new Prisma.Decimal(warning.current_total_gross),
          total_over_threshold: warning.total_over_threshold,
          new_work_lines: warning.new_work_lines,
        },
      ],
      skipDuplicates: true,
    });
    if (created.count !== 1) {
      return;
    }
    const row = await tx.workshopEstimateOverrun.findFirst({
      where: {
        tenant_id: tenantId,
        workshop_estimate_version_id: baselineVersionId,
      },
      select: { id: true },
    });
    if (!row) {
      throw new Error(
        'The overrun record was not readable after it was written.',
      );
    }
    await tx.auditLog.create({
      data: {
        tenant_id: tenantId,
        entity_type: 'WorkshopEstimateOverrun',
        entity_id: row.id,
        action: AuditLogAction.CREATE,
        actor_type: AuditActorType.SYSTEM,
        source: 'workshop-estimate-overrun',
        after: {
          workshop_estimate_version_id: baselineVersionId,
          detected_at: detectedAt.toISOString(),
          approved_total_gross: warning.approved_total_gross,
          detected_total_gross: warning.current_total_gross,
          total_over_threshold: warning.total_over_threshold,
          new_work_lines: warning.new_work_lines,
        },
      },
    });
  });
}
