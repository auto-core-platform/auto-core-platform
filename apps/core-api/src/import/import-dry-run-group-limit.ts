import { skuKey } from '../inventory/catalog-item-sku.js';
import { ImportEntityType, ImportRowAction } from '@prisma/client';
import { cell } from './canonical-csv-cell.util.js';
import { rowToRecord, type ParsedCsv } from './csv-parse.util.js';
import { dryRunRowNoForSlice } from './import-dry-run-plan-budget.js';
import type { ImportDryRunPlanBudget } from './import-type-handler.js';
import { IMPORT_ERROR_CODES } from './import.constants.js';
import type { DryRunRowResult } from './import.types.js';
import { collectReconcileKeyGroups } from './import-dry-run-reconcile.keys.js';

/** Max rows per reconcile group (vehicle party block, duplicate-key span, etc.). */
export const IMPORT_RECONCILE_GROUP_MAX_ROWS = 1000;

export function dryRunImportGroupTooLargeRow(
  rowNo: number,
  externalId: string | null,
): DryRunRowResult {
  return {
    row_no: rowNo,
    external_id: externalId,
    action: ImportRowAction.ERROR,
    entity_id: null,
    errors: [
      {
        code: IMPORT_ERROR_CODES.GROUP_TOO_LARGE,
        message: `Import group exceeds ${IMPORT_RECONCILE_GROUP_MAX_ROWS} rows; split the file`,
      },
    ],
    warnings: [],
    normalized: null,
  };
}

function trackKey(groups: Map<string, number[]>, key: string, rowNo: number) {
  const list = groups.get(key) ?? [];
  list.push(rowNo);
  groups.set(key, list);
}

type ParsedRowTracker = (
  groups: Map<string, number[]>,
  record: Record<string, string>,
  mapping: Record<string, string>,
  rowNo: number,
) => void;

function trackCustomerEmailGroup(
  groups: Map<string, number[]>,
  record: Record<string, string>,
  mapping: Record<string, string>,
  rowNo: number,
) {
  const email = cell(record, mapping, 'email').trim().toLowerCase();
  if (email) {
    trackKey(groups, `email:${email}`, rowNo);
  }
}

function trackVehicleVinGroup(
  groups: Map<string, number[]>,
  record: Record<string, string>,
  mapping: Record<string, string>,
  rowNo: number,
) {
  const vin = cell(record, mapping, 'vin').trim().toUpperCase();
  if (vin) {
    trackKey(groups, `vin:${vin}`, rowNo);
  }
}

function trackLaborCodeGroup(
  groups: Map<string, number[]>,
  record: Record<string, string>,
  mapping: Record<string, string>,
  rowNo: number,
) {
  const code = cell(record, mapping, 'code').trim().toLowerCase();
  if (code) {
    trackKey(groups, `code:${code}`, rowNo);
  }
}

function trackPartGroup(
  groups: Map<string, number[]>,
  record: Record<string, string>,
  mapping: Record<string, string>,
  rowNo: number,
) {
  const sku = cell(record, mapping, 'sku');
  if (sku) {
    trackKey(groups, `sku:${skuKey(sku)}`, rowNo);
  }
  const externalId = cell(record, mapping, 'external_id');
  if (externalId) {
    trackKey(groups, `super:${externalId}`, rowNo);
  }
  const successor = cell(record, mapping, 'superseded_by_external_id');
  if (successor) {
    trackKey(groups, `super:${successor}`, rowNo);
  }
}

function trackSupplierArticleGroup(
  groups: Map<string, number[]>,
  record: Record<string, string>,
  mapping: Record<string, string>,
  rowNo: number,
) {
  const article = cell(record, mapping, 'supplier_article_no');
  if (article) {
    trackKey(groups, `article:${article}`, rowNo);
  }
}

function trackVehicleExternalGroup(
  groups: Map<string, number[]>,
  record: Record<string, string>,
  mapping: Record<string, string>,
  rowNo: number,
) {
  const vehicleExternal = cell(record, mapping, 'vehicle_external_id');
  if (vehicleExternal) {
    trackKey(groups, `vehicle-ext:${vehicleExternal}`, rowNo);
  }
}

/** Standard times of one code and model are planned together: they can overlap. */
function trackLaborStandardTimeGroup(
  groups: Map<string, number[]>,
  record: Record<string, string>,
  mapping: Record<string, string>,
  rowNo: number,
) {
  const code = cell(record, mapping, 'code').trim().toLowerCase();
  const model = cell(record, mapping, 'model').trim().toLowerCase();
  if (code && model) {
    trackKey(groups, `time:${code}|${model}`, rowNo);
  }
}

/** Orders of one vehicle, tasks of one order and lines of one task are checked against each other. */
function trackOpenOrderGroup(
  groups: Map<string, number[]>,
  record: Record<string, string>,
  mapping: Record<string, string>,
  rowNo: number,
) {
  // The planner limits the lines of an order itself, over all its tasks.
  if (mapping.task_external_id) return;
  const parent =
    cell(record, mapping, 'order_external_id') ||
    cell(record, mapping, 'vehicle_external_id');
  if (parent) {
    trackKey(groups, `parent:${parent}`, rowNo);
  }
}

const PARSED_ROW_TRACKERS: Partial<Record<ImportEntityType, ParsedRowTracker>> =
  {
    [ImportEntityType.CUSTOMER]: trackCustomerEmailGroup,
    [ImportEntityType.VEHICLE]: trackVehicleVinGroup,
    [ImportEntityType.LABOR_OPERATION]: trackLaborCodeGroup,
    [ImportEntityType.LABOR_STANDARD_TIME]: trackLaborStandardTimeGroup,
    [ImportEntityType.SUPPLIER_PRICE_LIST]: trackSupplierArticleGroup,
    [ImportEntityType.PART]: trackPartGroup,
    [ImportEntityType.VEHICLE_PARTY]: trackVehicleExternalGroup,
    [ImportEntityType.VEHICLE_DUE_DATE]: trackVehicleExternalGroup,
    [ImportEntityType.VEHICLE_NOTICE]: trackVehicleExternalGroup,
    [ImportEntityType.TYRE_SET]: trackVehicleExternalGroup,
    [ImportEntityType.OPEN_WORKSHOP_ORDER]: trackOpenOrderGroup,
  };

function trackParsedCsvRowEntity(
  groups: Map<string, number[]>,
  entityType: ImportEntityType,
  record: Record<string, string>,
  mapping: Record<string, string>,
  rowNo: number,
) {
  PARSED_ROW_TRACKERS[entityType]?.(groups, record, mapping, rowNo);
}

function collectGroupsFromParsedCsv(
  parsed: ParsedCsv,
  mapping: Record<string, string>,
  entityType: ImportEntityType,
  budget?: ImportDryRunPlanBudget,
): Map<string, number[]> {
  const groups = new Map<string, number[]>();
  for (let index = 0; index < parsed.rows.length; index++) {
    const rowNo = dryRunRowNoForSlice(budget, index);
    const record = rowToRecord(parsed.headers, parsed.rows[index]);
    const externalId = mapping.external_id
      ? cell(record, mapping, 'external_id') || null
      : null;
    if (externalId) {
      trackKey(groups, `ext:${externalId}`, rowNo);
    }
    trackParsedCsvRowEntity(groups, entityType, record, mapping, rowNo);
  }
  return groups;
}

export function oversizedImportGroupRowNos(
  groups: Map<string, number[]>,
  maxRows = IMPORT_RECONCILE_GROUP_MAX_ROWS,
): Set<number> {
  const oversized = new Set<number>();
  for (const rowNos of groups.values()) {
    if (rowNos.length > maxRows) {
      for (const rowNo of rowNos) {
        oversized.add(rowNo);
      }
    }
  }
  return oversized;
}

export function guardDryRunGroupCap(
  oversized: Set<number>,
  rowNo: number,
  externalId: string | null,
  plan: () => DryRunRowResult,
): DryRunRowResult {
  if (oversized.has(rowNo)) {
    return dryRunImportGroupTooLargeRow(rowNo, externalId);
  }
  return plan();
}

export function oversizedRowNosFromParsedCsv(
  parsed: ParsedCsv,
  mapping: Record<string, string>,
  entityType: ImportEntityType,
  budget?: ImportDryRunPlanBudget,
): Set<number> {
  return oversizedImportGroupRowNos(
    collectGroupsFromParsedCsv(parsed, mapping, entityType, budget),
  );
}

export function oversizedRowNosFromImportJobRows(
  entityType: ImportEntityType,
  rows: Array<{
    row_no: number;
    external_id: string | null;
    normalized_json: unknown;
  }>,
): Set<number> {
  return oversizedImportGroupRowNos(
    collectReconcileKeyGroups(entityType, rows),
  );
}
