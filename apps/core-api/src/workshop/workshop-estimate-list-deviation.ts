import type { EstimatePricing } from './workshop-estimate-lines.helpers.js';
import {
  Prisma,
  WorkshopEstimateStatus,
  WorkshopOrderStatus,
} from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  buildCurrentEstimateForBaseline,
  buildWorkshopEstimateLines,
  buildWorkshopEstimateTotals,
  collectEstimateSourceLines,
} from './workshop-estimate-lines.helpers.js';
import {
  detectChangeSinceSend,
  type SentEstimateContent,
} from './workshop-estimate-sent-change.js';
import { ORDER_LINES_SELECT } from './workshop-estimate-overrun-sync.js';
import { needsCustomerNotice } from './workshop-estimate-overrun-tracking.helpers.js';
import type { EstimateScope } from './workshop-estimate-scope.js';
import type { SiteEstimateVersionListRow } from './workshop-estimate-version-site-list.read.types.js';
import { toMoney } from '../invoices/invoice-snapshot-v2.helpers.js';
import { selectEstimate } from './workshop-estimate-selection.js';
import type { WorkshopEstimateSnapshot } from './workshop-estimate-snapshot.js';

/** What the estimates list shows next to an approved estimate (AUT-1928). */
export type EstimateListDeviation = {
  current_total_gross: string | null;
  deviation_pct: string | null;
  deviates: boolean;
  /** AUT-3878: a sent estimate whose order no longer matches what the customer got. */
  changed_since_send: boolean;
  /** Gross total of the order now, for a draft whose own total is not fixed until it is sent (AUT-1933). */
  draft_preview_total_gross: string | null;
  /** Number of estimate lines of a draft; 0 marks an empty draft (AUT-1933). */
  draft_line_count: number | null;
};

export const NO_ESTIMATE_DEVIATION: EstimateListDeviation = {
  current_total_gross: null,
  deviation_pct: null,
  deviates: false,
  changed_since_send: false,
  draft_preview_total_gross: null,
  draft_line_count: null,
};

/**
 * Versions of the deviation filter: approved baselines whose stored overrun state (kept in step with the order on every
 * line write) is over the threshold and whose customer has not been told the current total. One rule for the filter
 * and the chip.
 */
export async function findDeviatingVersionIds(
  prisma: Pick<PrismaService, 'workshopEstimateOverrun'>,
  scope: EstimateScope,
): Promise<string[]> {
  const overruns = prisma.workshopEstimateOverrun;
  const rows = await overruns.findMany({
    where: {
      tenant_id: scope.tenantId,
      version: {
        status: WorkshopEstimateStatus.APPROVED,
        estimate: {
          site_id: scope.siteId,
          workshop_order: { status: { not: WorkshopOrderStatus.INVOICED } },
        },
      },
      total_over_threshold: true,
      OR: [
        { notified_at: null },
        {
          NOT: {
            notified_amount_gross: {
              equals: overruns.fields.detected_total_gross,
            },
          },
        },
      ],
    },
    select: { workshop_estimate_version_id: true },
  });
  return rows.map((row) => row.workshop_estimate_version_id);
}

type OrderReader = Pick<Prisma.TransactionClient['workshopOrder'], 'findMany'>;

/**
 * Current order total against the approved total. `deviates` follows the overrun rule: the total is above
 * approved × (1 + threshold) and the customer was not told the current total.
 */
export function computeEstimateDeviation(params: {
  approvedGross: Prisma.Decimal;
  currentGross: Prisma.Decimal;
  thresholdPct: Prisma.Decimal.Value;
  overrun: SiteEstimateVersionListRow['overrun'];
}): EstimateListDeviation {
  const { approvedGross, currentGross, overrun } = params;
  const current = currentGross.toFixed(2);
  if (approvedGross.lessThanOrEqualTo(0)) {
    return {
      ...NO_ESTIMATE_DEVIATION,
      current_total_gross: current,
    };
  }
  const limit = approvedGross.mul(
    new Prisma.Decimal(1).add(toMoney(params.thresholdPct).div(100)),
  );
  const overThreshold = currentGross.greaterThan(limit);
  const notified = overrun ?? {
    notified_at: null,
    notified_amount_gross: null,
  };
  return {
    ...NO_ESTIMATE_DEVIATION,
    current_total_gross: current,
    deviation_pct: currentGross
      .sub(approvedGross)
      .div(approvedGross)
      .mul(100)
      .toDecimalPlaces(1)
      .toFixed(1),
    deviates: overThreshold && needsCustomerNotice(current, notified),
  };
}

/** Reads the snapshot lines of the approved versions of a page. */
export type VersionSnapshotReader = {
  findMany: (args: {
    where: { tenant_id: string; id: { in: string[] } };
    select: { id: true; snapshot: true; declined_task_ids: true };
  }) => Promise<
    Array<{
      id: string;
      snapshot: Prisma.JsonValue;
      declined_task_ids?: string[];
    }>
  >;
};

/** `approvedGross` is set after a partial approval, where the sent total is not what was approved. */
type ListBaseline = SentEstimateContent & { approvedGross?: Prisma.Decimal };

async function loadBaselines(
  versions: VersionSnapshotReader | undefined,
  approved: SiteEstimateVersionListRow[],
  tenantId: string,
): Promise<Map<string, ListBaseline>> {
  const result = new Map<string, ListBaseline>();
  if (!versions || approved.length === 0) return result;
  const found = await versions.findMany({
    where: { tenant_id: tenantId, id: { in: approved.map((row) => row.id) } },
    select: { id: true, snapshot: true, declined_task_ids: true },
  });
  for (const version of found) {
    const snapshot =
      version.snapshot as unknown as WorkshopEstimateSnapshot | null;
    if (snapshot?.lines && snapshot.totals) {
      const { lines, totals } = selectEstimate(
        snapshot,
        version.declined_task_ids,
      );
      result.set(version.id, {
        lines,
        totals,
        ...(version.declined_task_ids?.length
          ? { approvedGross: toMoney(totals.total_gross) }
          : {}),
      });
    }
  }
  return result;
}

/**
 * Deviation per approved row of one page: one order read for the page, in the tenant and site of the list.
 * Draft rows get their preview, sent rows only an entry when the order changed (AUT-3878).
 */
export async function loadEstimateDeviations(
  orders: OrderReader,
  scope: EstimateScope,
  rows: SiteEstimateVersionListRow[],
  thresholdPct: string,
  pricing: EstimatePricing,
  versions?: VersionSnapshotReader,
): Promise<Map<string, EstimateListDeviation>> {
  const approved = rows.filter(
    (row) => row.status === WorkshopEstimateStatus.APPROVED && row.total_gross,
  );
  const drafts = rows.filter(
    (row) => row.status === WorkshopEstimateStatus.DRAFT,
  );
  // Without the snapshots there is nothing to compare a sent version with.
  const sent = versions
    ? rows.filter((row) => row.status === WorkshopEstimateStatus.SENT)
    : [];
  const relevant = [...approved, ...drafts, ...sent];
  const result = new Map<string, EstimateListDeviation>();
  if (relevant.length === 0) {
    return result;
  }
  const baselines = await loadBaselines(
    versions,
    [...approved, ...sent],
    scope.tenantId,
  );
  const orderRows = await orders.findMany({
    where: {
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
      id: { in: relevant.map((row) => row.estimate.workshop_order_id) },
    },
    select: { id: true, status: true, ...ORDER_LINES_SELECT },
  });
  const byId = new Map(orderRows.map((order) => [order.id, order]));
  for (const row of drafts) {
    const order = byId.get(row.estimate.workshop_order_id);
    if (!order) continue;
    const lines = buildWorkshopEstimateLines(
      collectEstimateSourceLines(order.tasks),
      pricing,
    );
    result.set(row.id, {
      ...NO_ESTIMATE_DEVIATION,
      draft_preview_total_gross: buildWorkshopEstimateTotals(lines).total_gross,
      draft_line_count: lines.length,
    });
  }
  for (const row of sent) {
    const order = byId.get(row.estimate.workshop_order_id);
    const snapshot = baselines.get(row.id);
    // Like the order page: an invoiced order is no longer reported.
    if (
      !order ||
      !snapshot ||
      order.status === WorkshopOrderStatus.INVOICED ||
      !detectChangeSinceSend(order.tasks, snapshot, pricing)
    )
      continue;
    result.set(row.id, { ...NO_ESTIMATE_DEVIATION, changed_since_send: true });
  }
  for (const row of approved) {
    const order = byId.get(row.estimate.workshop_order_id);
    // An invoiced order is no longer open: neither the filter nor the chip report it.
    if (
      !order ||
      !row.total_gross ||
      order.status === WorkshopOrderStatus.INVOICED
    )
      continue;
    // Like with like: the order is priced the way the approved version was (older versions: old sum, ADR-0025).
    const currentGross = toMoney(
      buildCurrentEstimateForBaseline(
        collectEstimateSourceLines(order.tasks),
        baselines.get(row.id) ?? { lines: [], totals: {} },
        pricing,
      ).totalGross,
    );
    result.set(
      row.id,
      computeEstimateDeviation({
        approvedGross: baselines.get(row.id)?.approvedGross ?? row.total_gross,
        currentGross,
        thresholdPct,
        overrun: row.overrun,
      }),
    );
  }
  return result;
}
