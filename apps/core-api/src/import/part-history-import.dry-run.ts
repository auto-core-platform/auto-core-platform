import { ImportEntityType } from '@prisma/client';
import { skuKey } from '../inventory/catalog-item-sku.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { dateToDay } from '../vehicle/vehicle-party-date.util.js';
import { cell } from './canonical-csv-cell.util.js';
import type { ParsedCsv } from './csv-parse.util.js';
import { sliceDryRunRows } from './import-dry-run-slice.util.js';
import type { ImportDryRunInput } from './import-type-handler.js';
import type { DryRunRowResult } from './import.types.js';
import {
  parseImportMonth,
  partMonthKey,
  planPartMonthlyQuantityRow,
  planPartSiteHistoryRow,
  type PartHistoryPlanContext,
} from './part-history-import.logic.js';
import { loadPartsAndSites } from './part-site-setting-import.dry-run.js';
import { partSiteKey } from './part-site-setting-import.logic.js';
import { loadSiteCutoverDays } from './site-cutover-day.js';

/** Different cells of one column in the slice. */
function cellsOf(
  records: Array<Record<string, string>>,
  mapping: Record<string, string>,
  field: string,
): string[] {
  return [...new Set(records.map((record) => cell(record, mapping, field)))];
}

/** What both files need, and the filter for the stored rows of the slice. */
async function loadSlice(
  prisma: PrismaService,
  { tenantId, mapping }: ImportDryRunInput,
  records: Array<Record<string, string>>,
) {
  const { partBySku, siteIdByCode, sites } = await loadPartsAndSites(
    prisma,
    tenantId,
  );
  const siteCodes = new Set(cellsOf(records, mapping, 'site_code'));
  const sliceSites = sites.filter((site) => siteCodes.has(site.code));
  const partIds = cellsOf(records, mapping, 'part_number').flatMap(
    (partNumber) => partBySku.get(skuKey(partNumber))?.id ?? [],
  );
  const context: PartHistoryPlanContext = {
    partBySku,
    siteIdByCode,
    cutoverDayBySite: await loadSiteCutoverDays(
      prisma,
      tenantId,
      sliceSites,
      new Date(),
    ),
    seenInFile: new Map(),
  };
  const where = {
    tenant_id: tenantId,
    site_id: { in: sliceSites.map((site) => site.id) },
    catalog_item_id: { in: [...new Set(partIds)] },
  };
  return { context, where };
}

/** Plans the dates of a slice against the stored ones. */
export async function planPartSiteHistoryDryRun(
  prisma: PrismaService,
  input: ImportDryRunInput,
  parsed: ParsedCsv,
): Promise<DryRunRowResult[]> {
  const rows = sliceDryRunRows(
    input,
    parsed,
    ImportEntityType.PART_SITE_HISTORY,
  );
  const { context, where } = await loadSlice(prisma, input, rows.records);
  const stored = await prisma.catalogItemSiteHistory.findMany({
    where,
    select: {
      catalog_item_id: true,
      site_id: true,
      last_issue_date: true,
      last_receipt_date: true,
      first_receipt_date: true,
    },
  });
  const ctx = {
    ...context,
    datesByKey: new Map(
      stored.map((row) => [
        partSiteKey(row.catalog_item_id, row.site_id),
        {
          last_issue_date: dateToDay(row.last_issue_date),
          last_receipt_date: dateToDay(row.last_receipt_date),
          first_receipt_date: dateToDay(row.first_receipt_date),
        },
      ]),
    ),
  };
  return rows.plan((rowNo, record) =>
    planPartSiteHistoryRow(rowNo, record, input.mapping, ctx),
  );
}

/** Plans the months of a slice against the stored ones. */
export async function planPartMonthlyQuantityDryRun(
  prisma: PrismaService,
  input: ImportDryRunInput,
  parsed: ParsedCsv,
): Promise<DryRunRowResult[]> {
  const rows = sliceDryRunRows(
    input,
    parsed,
    ImportEntityType.PART_SITE_MONTHLY_QUANTITY,
  );
  const { context, where } = await loadSlice(prisma, input, rows.records);
  const months = cellsOf(rows.records, input.mapping, 'month').flatMap(
    (raw) => parseImportMonth(raw) ?? [],
  );
  const stored = await prisma.catalogItemMonthlyHistory.findMany({
    where: {
      ...where,
      month: {
        in: [...new Set(months)].map(
          (month) => new Date(`${month}-01T00:00:00.000Z`),
        ),
      },
    },
    select: {
      catalog_item_id: true,
      site_id: true,
      month: true,
      quantity: true,
    },
  });
  const ctx = {
    ...context,
    quantityByKey: new Map(
      stored.map((row) => [
        partMonthKey(
          row.catalog_item_id,
          row.site_id,
          row.month.toISOString().slice(0, 7),
        ),
        Number(row.quantity),
      ]),
    ),
  };
  return rows.plan((rowNo, record) =>
    planPartMonthlyQuantityRow(rowNo, record, input.mapping, ctx),
  );
}
