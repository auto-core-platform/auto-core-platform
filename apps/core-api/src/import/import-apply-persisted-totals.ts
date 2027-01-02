import { ImportRowAction, type Prisma } from '@prisma/client';
import { priceLossTotals } from './import-totals.util.js';
import type { ImportJobTotals } from './import.types.js';

/** Dry-run counts that the rows' actions cannot restore. */
type CarriedTotals = Pick<
  ImportJobTotals,
  | 'flagged_jumps'
  | 'price_below_cost'
  | 'price_no_markup'
  | 'shared_email'
  | 'unknown_year'
>;

function totalsFromActionGroups(
  groups: Array<{ action: ImportRowAction; count: number }>,
  expectedRows: number,
  carried?: CarriedTotals,
): ImportJobTotals {
  const totals: ImportJobTotals = {
    rows: expectedRows,
    create: 0,
    update: 0,
    skip: 0,
    error: 0,
    ...carried,
  };
  for (const group of groups) {
    if (group.action === ImportRowAction.CREATE) totals.create = group.count;
    else if (group.action === ImportRowAction.UPDATE)
      totals.update = group.count;
    else if (group.action === ImportRowAction.SKIP) totals.skip = group.count;
    else if (group.action === ImportRowAction.ERROR) totals.error = group.count;
  }
  return totals;
}

/** Final apply totals from persisted import_job_rows (same transaction as APPLIED). */
export async function tallyImportApplyTotalsFromRows(
  tx: Prisma.TransactionClient,
  tenantId: string,
  jobId: string,
  expectedRows: number,
  carried?: CarriedTotals,
): Promise<ImportJobTotals> {
  const groups = await tx.importJobRow.groupBy({
    by: ['action'],
    where: { tenant_id: tenantId, import_job_id: jobId },
    _count: { _all: true },
  });
  return totalsFromActionGroups(
    groups.map((group) => ({
      action: group.action,
      count: group._count._all,
    })),
    expectedRows,
    carried,
  );
}

export async function readImportJobExpectedRowCount(
  tx: Prisma.TransactionClient,
  tenantId: string,
  jobId: string,
): Promise<{ expectedRows: number; carried: CarriedTotals }> {
  const job = await tx.importJob.findFirst({
    where: { tenant_id: tenantId, id: jobId },
    select: { totals_json: true },
  });
  const stored = (job?.totals_json ?? {}) as ImportJobTotals;
  return {
    expectedRows: stored.rows ?? 0,
    carried: {
      ...(stored.flagged_jumps !== undefined
        ? { flagged_jumps: stored.flagged_jumps }
        : {}),
      ...priceLossTotals(stored),
    },
  };
}
