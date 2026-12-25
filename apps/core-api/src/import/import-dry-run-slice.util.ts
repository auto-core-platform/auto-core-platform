import {
  ImportEntityType,
  ImportJobStatus,
  ImportRowAction,
} from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ParsedCsv } from './csv-parse.util.js';
import {
  guardDryRunGroupCap,
  oversizedRowNosFromParsedCsv,
} from './import-dry-run-group-limit.js';
import { planParsedCsvRowsWithBudget } from './import-dry-run-plan-budget.js';
import type { ImportDryRunInput } from './import-type-handler.js';
import type { DryRunRowResult, ImportJobTotals } from './import.types.js';

type RowPlanner = (
  rowNo: number,
  record: Record<string, string>,
) => DryRunRowResult;

/**
 * The rows of a file within the plan budget, for planners that load their context for exactly these rows
 * before they plan them.
 */
export function sliceDryRunRows(
  input: ImportDryRunInput,
  parsed: ParsedCsv,
  entityType: ImportEntityType,
) {
  const oversized = oversizedRowNosFromParsedCsv(
    parsed,
    input.mapping,
    entityType,
    input.planBudget,
  );
  const slice: Array<{ rowNo: number; record: Record<string, string> }> = [];
  planParsedCsvRowsWithBudget(parsed, input.planBudget, (rowNo, record) => {
    slice.push({ rowNo, record });
    return {
      row_no: rowNo,
      external_id: null,
      action: ImportRowAction.SKIP,
      entity_id: null,
      errors: [],
      warnings: [],
      normalized: null,
    };
  });
  return {
    records: slice.map((entry) => entry.record),
    plan: (planRow: RowPlanner): DryRunRowResult[] =>
      slice.map(({ rowNo, record }) =>
        guardDryRunGroupCap(
          oversized,
          rowNo,
          record[input.mapping.external_id ?? ''] ?? null,
          () => planRow(rowNo, record),
        ),
      ),
  };
}

export async function loadImportJobOptions<T>(
  prisma: PrismaService,
  tenantId: string,
  jobId: string,
): Promise<T> {
  const job = await prisma.importJob.findFirst({
    where: { tenant_id: tenantId, id: jobId },
    select: { options_json: true },
  });
  return (job?.options_json ?? {}) as T;
}

/**
 * The sync dry run stored its totals before the finish hook; a background job is not DRY_RUN_DONE yet
 * and persists the returned totals itself.
 */
export async function storeDryRunTotals(
  prisma: PrismaService,
  tenantId: string,
  jobId: string,
  totals: ImportJobTotals,
): Promise<void> {
  await prisma.importJob.updateMany({
    where: {
      tenant_id: tenantId,
      id: jobId,
      status: ImportJobStatus.DRY_RUN_DONE,
    },
    data: { totals_json: totals },
  });
}
