import type { EstimatePricing } from './workshop-estimate-lines.helpers.js';
import { loadEstimatePricing } from './workshop-estimate-pricing.js';
import { Logger } from '@nestjs/common';
import {
  AuditActorType,
  AuditLogAction,
  Prisma,
  WorkshopEstimateStatus,
  WorkshopOrderStatus,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { WorkshopEstimateOverrunWarning } from './workshop-estimate-overrun.helpers.js';
import { isOverrunOpen } from './workshop-estimate-overrun-tracking.helpers.js';
import type { EstimateScope } from './workshop-estimate-scope.js';
import {
  ORDER_LINES_SELECT,
  evaluateOverrun,
  readOverrunThresholdPct,
} from './workshop-estimate-overrun-sync.js';

const logger = new Logger('WorkshopEstimateDeviationRefresh');

/** Baselines handled per round: the queries per round are fixed, so the count does not grow with the site. */
const CHUNK_SIZE = 500;

/**
 * Brings the stored overrun state of every open approved estimate of the site in step with its order, before the
 * "Weicht ab" filter reads it. Not every path that writes order lines calls the sync (part reservations, loaner fees,
 * position plans), a changed threshold does not touch the records, and records from before the filter do not exist
 * yet: this makes the filter and the live chip agree whatever wrote the lines.
 *
 * Batched: per chunk one read of the baselines, the orders and the stored rows, then one `createMany` (plus one
 * audit `createMany`) for first detections and one update per row whose value really changed. Unchanged rows cost
 * nothing. Note that this makes the list read a write path (system audit row on first detection, ADR-0025); do not
 * move the list to a read-only replica without moving this refresh.
 *
 * Best effort like the sync after a write: an error is logged and the list reads the stored state.
 */
export async function refreshSiteOverrunState(
  prisma: PrismaService,
  scope: EstimateScope,
): Promise<void> {
  try {
    const thresholdPct = await readOverrunThresholdPct(prisma, scope.tenantId);
    let after: string | undefined;
    for (;;) {
      const last = await refreshChunk(prisma, scope, thresholdPct, after);
      if (last === null) return;
      after = last;
    }
  } catch (error) {
    logger.warn(
      `Overrun state refresh failed, the list uses the stored state: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

type Detection = {
  row: Prisma.WorkshopEstimateOverrunCreateManyInput & { id: string };
  audit: Prisma.InputJsonObject;
};

type Chunk = Awaited<ReturnType<typeof loadChunk>>;
type StoredUpdate = {
  id: string;
  /** The reaction that was read: a notice written meanwhile is not overwritten with a stale marker. */
  reaction: Prisma.WorkshopEstimateOverrunWhereInput['customer_reaction'];
  data: Prisma.WorkshopEstimateOverrunUpdateManyMutationInput;
};

/** Refreshes one chunk after the given id; returns the last id, or null when the chunk was the final one. */
async function refreshChunk(
  prisma: PrismaService,
  scope: EstimateScope,
  thresholdPct: string,
  after: string | undefined,
): Promise<string | null> {
  const chunk = await loadChunk(prisma, scope, after);
  if (chunk.baselines.length === 0) return null;
  const { created, updates } = planChunk(
    chunk,
    scope.tenantId,
    thresholdPct,
    new Date(),
    await loadEstimatePricing(prisma, scope.tenantId, scope.siteId),
  );
  if (created.length > 0) {
    await recordFirstDetections(prisma, scope.tenantId, created);
  }
  for (const update of updates) {
    await prisma.workshopEstimateOverrun.updateMany({
      where: {
        id: update.id,
        tenant_id: scope.tenantId,
        customer_reaction: update.reaction,
      },
      data: update.data,
    });
  }
  return chunk.baselines.length < CHUNK_SIZE
    ? null
    : chunk.baselines[chunk.baselines.length - 1].id;
}

/** One chunk of baselines with their orders and stored rows: three reads, whatever the chunk holds. */
async function loadChunk(
  prisma: PrismaService,
  scope: EstimateScope,
  after: string | undefined,
) {
  const { tenantId, siteId } = scope;
  const baselines = await prisma.workshopEstimateVersion.findMany({
    where: {
      tenant_id: tenantId,
      status: WorkshopEstimateStatus.APPROVED,
      ...(after ? { id: { gt: after } } : {}),
      estimate: {
        site_id: siteId,
        workshop_order: { status: { not: WorkshopOrderStatus.INVOICED } },
      },
    },
    orderBy: { id: 'asc' },
    take: CHUNK_SIZE,
    select: {
      id: true,
      snapshot: true,
      declined_task_ids: true,
      estimate: { select: { workshop_order_id: true } },
    },
  });
  if (baselines.length === 0) {
    return { baselines, orders: [], stored: [] };
  }
  const [orders, stored] = await Promise.all([
    prisma.workshopOrder.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        id: { in: baselines.map((row) => row.estimate.workshop_order_id) },
      },
      select: { id: true, ...ORDER_LINES_SELECT },
    }),
    prisma.workshopEstimateOverrun.findMany({
      where: {
        tenant_id: tenantId,
        workshop_estimate_version_id: { in: baselines.map((row) => row.id) },
      },
      select: {
        id: true,
        workshop_estimate_version_id: true,
        total_over_threshold: true,
        new_work_lines: true,
        detected_total_gross: true,
        notified_at: true,
        notified_amount_gross: true,
        customer_reaction: true,
        is_open: true,
      },
    }),
  ]);
  return { baselines, orders, stored };
}

/** What the chunk needs written: records for first detections and updates of the rows whose value changed. */
function planChunk(
  chunk: Chunk,
  tenantId: string,
  thresholdPct: string,
  detectedAt: Date,
  pricing: EstimatePricing,
): { created: Detection[]; updates: StoredUpdate[] } {
  const orderById = new Map(chunk.orders.map((order) => [order.id, order]));
  const storedByVersion = new Map(
    chunk.stored.map((row) => [row.workshop_estimate_version_id, row]),
  );
  const created: Detection[] = [];
  const updates: StoredUpdate[] = [];
  for (const baseline of chunk.baselines) {
    const order = orderById.get(baseline.estimate.workshop_order_id);
    if (!order || !baseline.snapshot) continue;
    const { warning, currentGross } = evaluateOverrun(
      baseline,
      order,
      thresholdPct,
      pricing,
    );
    const row = storedByVersion.get(baseline.id);
    if (!row) {
      if (warning) {
        created.push(
          firstDetection(tenantId, baseline.id, warning, detectedAt),
        );
      }
      continue;
    }
    const totalOver = warning?.total_over_threshold ?? false;
    const newLines = warning?.new_work_lines ?? false;
    const isOpen = isOverrunOpen(warning, row);
    const unchanged =
      row.total_over_threshold === totalOver &&
      row.new_work_lines === newLines &&
      row.detected_total_gross.equals(currentGross) &&
      row.is_open === isOpen;
    if (!unchanged) {
      updates.push({
        id: row.id,
        reaction: row.customer_reaction,
        data: {
          is_open: isOpen,
          total_over_threshold: totalOver,
          new_work_lines: newLines,
          detected_total_gross: currentGross,
        },
      });
    }
  }
  return { created, updates };
}

function firstDetection(
  tenantId: string,
  versionId: string,
  warning: WorkshopEstimateOverrunWarning,
  detectedAt: Date,
): Detection {
  return {
    row: {
      id: randomUUID(),
      tenant_id: tenantId,
      workshop_estimate_version_id: versionId,
      detected_at: detectedAt,
      approved_total_gross: new Prisma.Decimal(warning.approved_total_gross),
      detected_total_gross: new Prisma.Decimal(warning.current_total_gross),
      total_over_threshold: warning.total_over_threshold,
      new_work_lines: warning.new_work_lines,
    },
    audit: {
      workshop_estimate_version_id: versionId,
      detected_at: detectedAt.toISOString(),
      approved_total_gross: warning.approved_total_gross,
      detected_total_gross: warning.current_total_gross,
      total_over_threshold: warning.total_over_threshold,
      new_work_lines: warning.new_work_lines,
    },
  };
}

/**
 * First detections of a chunk: one insert, then one audit row each for the records this call really created (a
 * concurrent request may have won a duplicate, which `skipDuplicates` drops and which then gets no second audit row).
 */
async function recordFirstDetections(
  prisma: PrismaService,
  tenantId: string,
  created: Detection[],
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.workshopEstimateOverrun.createMany({
      data: created.map((detection) => detection.row),
      skipDuplicates: true,
    });
    const written = await tx.workshopEstimateOverrun.findMany({
      where: {
        tenant_id: tenantId,
        id: { in: created.map((detection) => detection.row.id) },
      },
      select: { id: true },
    });
    const writtenIds = new Set(written.map((row) => row.id));
    const mine = created.filter((detection) =>
      writtenIds.has(detection.row.id),
    );
    if (mine.length === 0) return;
    await tx.auditLog.createMany({
      data: mine.map((detection) => ({
        tenant_id: tenantId,
        entity_type: 'WorkshopEstimateOverrun',
        entity_id: detection.row.id,
        action: AuditLogAction.CREATE,
        actor_type: AuditActorType.SYSTEM,
        source: 'workshop-estimate-overrun',
        after: detection.audit,
      })),
    });
  });
}
