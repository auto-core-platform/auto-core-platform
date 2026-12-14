import {
  Prisma,
  WorkshopEstimateStatus,
  WorkshopOrderStatus,
} from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  buildWorkshopEstimateLines,
  buildWorkshopEstimateLinesForBaseline,
  buildWorkshopEstimateTotals,
  collectEstimateSourceLines,
} from './workshop-estimate-lines.helpers.js';
import { ORDER_LINES_SELECT } from './workshop-estimate-overrun-sync.js';
import { needsCustomerNotice } from './workshop-estimate-overrun-tracking.helpers.js';
import type { EstimateScope } from './workshop-estimate-scope.js';
import type { SiteEstimateVersionListRow } from './workshop-estimate-version-site-list.read.types.js';
import type { ShopSuppliesSettings } from '../invoices/shop-supplies.helpers.js';
import { toMoney } from '../invoices/invoice-snapshot-v2.helpers.js';

/** What the estimates list shows next to an approved estimate (AUT-1928). */
export type EstimateListDeviation = {
  current_total_gross: string | null;
  deviation_pct: string | null;
  deviates: boolean;
  /** Gross total of the order now, for a draft whose own total is not fixed until it is sent (AUT-1933). */
  draft_preview_total_gross: string | null;
  /** Number of estimate lines of a draft; 0 marks an empty draft (AUT-1933). */
  draft_line_count: number | null;
};

export const NO_ESTIMATE_DEVIATION: EstimateListDeviation = {
  current_total_gross: null,
  deviation_pct: null,
  deviates: false,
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
    where: { id: { in: string[] } };
    select: { id: true; snapshot: true };
  }) => Promise<Array<{ id: string; snapshot: Prisma.JsonValue }>>;
};

async function loadBaselineLines(
  versions: VersionSnapshotReader | undefined,
  approved: SiteEstimateVersionListRow[],
): Promise<Map<string, Array<{ source_line_id: string }>>> {
  const result = new Map<string, Array<{ source_line_id: string }>>();
  if (!versions || approved.length === 0) return result;
  const found = await versions.findMany({
    where: { id: { in: approved.map((row) => row.id) } },
    select: { id: true, snapshot: true },
  });
  for (const version of found) {
    const lines = (
      version.snapshot as { lines?: Array<{ source_line_id: string }> } | null
    )?.lines;
    if (lines) result.set(version.id, lines);
  }
  return result;
}

/**
 * Deviation per approved row of one page: one order read for the page, in the tenant and site of the list.
 * Rows that are not approved get no entry.
 */
export async function loadEstimateDeviations(
  orders: OrderReader,
  scope: EstimateScope,
  rows: SiteEstimateVersionListRow[],
  thresholdPct: string,
  shopSupplies: ShopSuppliesSettings | null = null,
  versions?: VersionSnapshotReader,
): Promise<Map<string, EstimateListDeviation>> {
  const approved = rows.filter(
    (row) => row.status === WorkshopEstimateStatus.APPROVED && row.total_gross,
  );
  const drafts = rows.filter(
    (row) => row.status === WorkshopEstimateStatus.DRAFT,
  );
  const relevant = [...approved, ...drafts];
  const result = new Map<string, EstimateListDeviation>();
  if (relevant.length === 0) {
    return result;
  }
  const baselineLines = await loadBaselineLines(versions, approved);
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
      undefined,
      shopSupplies,
    );
    result.set(row.id, {
      ...NO_ESTIMATE_DEVIATION,
      draft_preview_total_gross: buildWorkshopEstimateTotals(lines).total_gross,
      draft_line_count: lines.length,
    });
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
    // Like with like: a baseline from before the shop supplies line has none (ADR-0025), so none is added now.
    const currentGross = toMoney(
      buildWorkshopEstimateTotals(
        buildWorkshopEstimateLinesForBaseline(
          collectEstimateSourceLines(order.tasks),
          baselineLines.get(row.id) ?? [],
          shopSupplies,
        ),
      ).total_gross,
    );
    result.set(
      row.id,
      computeEstimateDeviation({
        approvedGross: row.total_gross,
        currentGross,
        thresholdPct,
        overrun: row.overrun,
      }),
    );
  }
  return result;
}
