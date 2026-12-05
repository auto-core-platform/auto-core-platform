import { ImportRowAction } from '@prisma/client';
import {
  CANONICAL_ROW_ISSUE_CODES,
  errorRow,
  invalidIssue,
  type PreparedBase,
} from './canonical-csv-cell.util.js';
import { rowToRecord, type ParsedCsv } from './csv-parse.util.js';
import {
  dryRunRowNoForSlice,
  shouldStopDryRunPlanningAfterRow,
} from './import-dry-run-plan-budget.js';
import type { ImportDryRunInput } from './import-type-handler.js';
import type {
  DryRunRowResult,
  ImportJobOptions,
  ImportRowIssue,
} from './import.types.js';

const MAX_MILEAGE = 2147483647;

/** Absolute kilometers: digits only, 0 to 2147483647; blank is null. */
export function parseMileage(
  raw: string,
  issues: ImportRowIssue[],
): number | null {
  if (raw === '') {
    return null;
  }
  const value = /^(0|[1-9]\d*)$/.test(raw) ? Number(raw) : Number.NaN;
  if (!(value >= 0 && value <= MAX_MILEAGE)) {
    issues.push(
      invalidIssue(
        'due_mileage',
        'due_mileage must be an absolute kilometer value (digits only, 0-2147483647)',
      ),
    );
    return null;
  }
  return value;
}

/** A mapped OPEN target that differs is updated with `update_existing`, else skipped with a warning. */
export function decideOpenUpdate(
  prepared: PreparedBase<unknown>,
  differs: boolean,
  options: ImportJobOptions,
): void {
  if (!differs) {
    prepared.action = ImportRowAction.SKIP;
  } else if (options.update_existing === true) {
    prepared.action = ImportRowAction.UPDATE;
  } else {
    prepared.action = ImportRowAction.SKIP;
    prepared.warnings.push({
      code: CANONICAL_ROW_ISSUE_CODES.UPDATE_NOT_ENABLED,
      message: 'Existing notice differs; enable update_existing to apply it',
    });
  }
}

/** Resolves `vehicle_external_id`; false (with an issue) when it does not resolve in this tenant. */
export function resolvePreparedVehicle(
  prepared: PreparedBase<unknown>,
  vehicleIdByExternalId: Map<string, string>,
  vehicleExternalId: string,
): boolean {
  prepared.vehicleId = vehicleIdByExternalId.get(vehicleExternalId);
  if (prepared.vehicleId) {
    return true;
  }
  prepared.issues.push({
    code: CANONICAL_ROW_ISSUE_CODES.UNKNOWN_VEHICLE,
    message: 'vehicle_external_id does not resolve in this tenant',
    field: 'vehicle_external_id',
  });
  return false;
}

/** The dry-run row of a prepared canonical row. */
export function preparedToResult(item: PreparedBase<object>): DryRunRowResult {
  if (item.issues.length > 0 || !item.row) {
    return errorRow(item.rowNo, item.externalId, item.issues, item.warnings);
  }
  return {
    row_no: item.rowNo,
    external_id: item.externalId,
    action: item.action,
    entity_id: item.entityId,
    errors: [],
    warnings: item.warnings,
    normalized: { ...item.row, vehicle_id: item.vehicleId },
  };
}

/** The CSV rows of a dry-run slice, within the plan budget. */
export function collectDryRunRows(
  input: ImportDryRunInput,
  parsed: ParsedCsv,
): { rowNo: number; record: Record<string, string> }[] {
  const rows: { rowNo: number; record: Record<string, string> }[] = [];
  for (let index = 0; index < parsed.rows.length; index++) {
    if (shouldStopDryRunPlanningAfterRow(input.planBudget, rows.length)) {
      break;
    }
    rows.push({
      rowNo: dryRunRowNoForSlice(input.planBudget, index),
      record: rowToRecord(parsed.headers, parsed.rows[index]),
    });
    input.planBudget?.onAfterRowPlanned?.();
    if (shouldStopDryRunPlanningAfterRow(input.planBudget, rows.length)) {
      break;
    }
  }
  return rows;
}
