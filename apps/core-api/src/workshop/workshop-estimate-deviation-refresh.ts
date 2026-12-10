import { WorkshopEstimateStatus, WorkshopOrderStatus } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { EstimateScope } from './workshop-estimate-scope.js';
import {
  ORDER_LINES_SELECT,
  applyOverrunState,
  readOverrunThresholdPct,
} from './workshop-estimate-overrun-sync.js';

/** Upper bound of baselines brought up to date for one filter request. */
const REFRESH_LIMIT = 500;

/**
 * Brings the stored overrun state of every open approved estimate of the site in step with its order, before the
 * "Weicht ab" filter reads it. Not every path that writes order lines calls the sync (part reservations, loaner fees,
 * position plans), a changed threshold does not touch the records, and records from before the filter do not exist
 * yet: this makes the filter and the live chip agree whatever wrote the lines.
 */
export async function refreshSiteOverrunState(
  prisma: PrismaService,
  scope: EstimateScope,
): Promise<void> {
  const baselines = await prisma.workshopEstimateVersion.findMany({
    where: {
      tenant_id: scope.tenantId,
      status: WorkshopEstimateStatus.APPROVED,
      estimate: {
        site_id: scope.siteId,
        workshop_order: { status: { not: WorkshopOrderStatus.INVOICED } },
      },
    },
    orderBy: { id: 'asc' },
    take: REFRESH_LIMIT,
    select: {
      id: true,
      snapshot: true,
      estimate: { select: { workshop_order_id: true } },
    },
  });
  if (baselines.length === 0) {
    return;
  }
  const orders = await prisma.workshopOrder.findMany({
    where: {
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
      id: { in: baselines.map((row) => row.estimate.workshop_order_id) },
    },
    select: { id: true, ...ORDER_LINES_SELECT },
  });
  const byId = new Map(orders.map((order) => [order.id, order]));
  const thresholdPct = await readOverrunThresholdPct(prisma, scope.tenantId);
  for (const baseline of baselines) {
    const order = byId.get(baseline.estimate.workshop_order_id);
    if (order && baseline.snapshot) {
      await applyOverrunState(
        prisma,
        scope.tenantId,
        { id: baseline.id, snapshot: baseline.snapshot },
        order,
        thresholdPct,
      );
    }
  }
}
