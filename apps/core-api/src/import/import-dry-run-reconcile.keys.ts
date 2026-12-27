import { ImportEntityType } from '@prisma/client';
import { skuKey } from '../inventory/catalog-item-sku.js';
import { readableEan } from './supplier-price-list-ean.js';

export type ImportJobRowReconcileKeySource = {
  row_no: number;
  external_id: string | null;
  normalized_json: unknown;
};

function normalizedString(normalized: unknown, field: string): string | null {
  if (
    !normalized ||
    typeof normalized !== 'object' ||
    Array.isArray(normalized)
  ) {
    return null;
  }
  const value = (normalized as Record<string, unknown>)[field];
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function trackKey(groups: Map<string, number[]>, key: string, rowNo: number) {
  const list = groups.get(key) ?? [];
  list.push(rowNo);
  groups.set(key, list);
}

type RowKeyTracker = (
  groups: Map<string, number[]>,
  row: ImportJobRowReconcileKeySource,
) => void;

function trackExternalId(
  groups: Map<string, number[]>,
  row: ImportJobRowReconcileKeySource,
): void {
  if (row.external_id) {
    trackKey(groups, `ext:${row.external_id}`, row.row_no);
  }
}

function trackCustomerKeys(
  groups: Map<string, number[]>,
  row: ImportJobRowReconcileKeySource,
): void {
  // A row planned without the shared e-mail still belongs to its holder's group.
  const email =
    normalizedString(row.normalized_json, 'email') ??
    normalizedString(
      (row.normalized_json as { email_match?: unknown } | null)?.email_match,
      'email',
    );
  if (email) {
    trackKey(groups, `email:${email.toLowerCase()}`, row.row_no);
  }
}

function trackVendorKeys(
  groups: Map<string, number[]>,
  row: ImportJobRowReconcileKeySource,
): void {
  // Rows that target one stored vendor are re-planned together (e-mail-only claims).
  const vendorId =
    normalizedString(row.normalized_json, 'target_vendor_id') ??
    normalizedString(
      (row.normalized_json as { email_match?: unknown } | null)?.email_match,
      'vendor_id',
    );
  if (vendorId) {
    trackKey(groups, `vendor:${vendorId}`, row.row_no);
  }
}

function trackVehicleKeys(
  groups: Map<string, number[]>,
  row: ImportJobRowReconcileKeySource,
): void {
  const vin = normalizedString(row.normalized_json, 'vin');
  if (vin) {
    trackKey(groups, `vin:${vin.toUpperCase()}`, row.row_no);
  }
}

function trackLaborKeys(
  groups: Map<string, number[]>,
  row: ImportJobRowReconcileKeySource,
): void {
  const code = normalizedString(row.normalized_json, 'code');
  if (code) {
    trackKey(groups, `code:${code.toLowerCase()}`, row.row_no);
  }
}

function trackLaborStandardTimeKeys(
  groups: Map<string, number[]>,
  row: ImportJobRowReconcileKeySource,
): void {
  const code = normalizedString(row.normalized_json, 'code');
  const model = normalizedString(row.normalized_json, 'model');
  if (code && model) {
    trackKey(
      groups,
      `time:${code.toLowerCase()}|${model.toLowerCase()}`,
      row.row_no,
    );
  }
}

function trackVehicleBoundKeys(
  groups: Map<string, number[]>,
  row: ImportJobRowReconcileKeySource,
): void {
  const vehicleExternal = normalizedString(
    row.normalized_json,
    'vehicle_external_id',
  );
  if (vehicleExternal) {
    trackKey(groups, `vehicle-ext:${vehicleExternal}`, row.row_no);
  }
  const vehicleId = normalizedString(row.normalized_json, 'vehicle_id');
  if (vehicleId) {
    trackKey(groups, `vehicle:${vehicleId}`, row.row_no);
  }
}

function trackPartKeys(
  groups: Map<string, number[]>,
  row: ImportJobRowReconcileKeySource,
): void {
  const sku = normalizedString(row.normalized_json, 'sku');
  if (sku) {
    // Part numbers are unique regardless of case, like the planner compares them.
    trackKey(groups, `sku:${skuKey(sku)}`, row.row_no);
  }
  const successor = normalizedString(
    row.normalized_json,
    'superseded_by_external_id',
  );
  if (successor) {
    trackKey(groups, `super:${successor}`, row.row_no);
  }
  if (row.external_id) {
    trackKey(groups, `super:${row.external_id}`, row.row_no);
  }
}

function trackSupplierKeys(
  groups: Map<string, number[]>,
  row: ImportJobRowReconcileKeySource,
): void {
  // Numbers count without regard to case, and an EAN joins rows of different numbers.
  if (row.external_id) {
    trackKey(groups, `article:${row.external_id.toUpperCase()}`, row.row_no);
  }
  const ean = readableEan(normalizedString(row.normalized_json, 'ean'));
  if (ean) {
    trackKey(groups, `ean:${ean}`, row.row_no);
  }
}

/** Orders of one vehicle, tasks of one order and lines of one order are planned together. */
function trackOpenOrderKeys(
  groups: Map<string, number[]>,
  row: ImportJobRowReconcileKeySource,
): void {
  const parent =
    normalizedString(row.normalized_json, 'task_external_id') ??
    normalizedString(row.normalized_json, 'order_external_id');
  if (parent) {
    trackKey(groups, `parent:${parent}`, row.row_no);
    const orderId = normalizedString(row.normalized_json, 'order_id');
    if (orderId) trackKey(groups, `order:${orderId}`, row.row_no);
    return;
  }
  trackVehicleBoundKeys(groups, row);
}

const ENTITY_ROW_TRACKERS: Partial<Record<ImportEntityType, RowKeyTracker[]>> =
  {
    [ImportEntityType.CUSTOMER]: [trackCustomerKeys],
    [ImportEntityType.VENDOR]: [trackVendorKeys],
    [ImportEntityType.VEHICLE]: [trackVehicleKeys],
    [ImportEntityType.LABOR_OPERATION]: [trackLaborKeys],
    [ImportEntityType.LABOR_STANDARD_TIME]: [trackLaborStandardTimeKeys],
    [ImportEntityType.SUPPLIER_PRICE_LIST]: [trackSupplierKeys],
    [ImportEntityType.PART]: [trackPartKeys],
    [ImportEntityType.VEHICLE_PARTY]: [trackVehicleBoundKeys],
    [ImportEntityType.VEHICLE_DUE_DATE]: [trackVehicleBoundKeys],
    [ImportEntityType.VEHICLE_NOTICE]: [trackVehicleBoundKeys],
    [ImportEntityType.TYRE_SET]: [trackVehicleBoundKeys],
    [ImportEntityType.OPEN_WORKSHOP_ORDER]: [trackOpenOrderKeys],
  };

/** Reconcile grouping keys for one persisted import row (matches dry-run group cap rules). */
export function collectReconcileKeyGroups(
  entityType: ImportEntityType,
  rows: ImportJobRowReconcileKeySource[],
): Map<string, number[]> {
  const groups = new Map<string, number[]>();
  const trackers = ENTITY_ROW_TRACKERS[entityType] ?? [];
  for (const row of rows) {
    trackExternalId(groups, row);
    for (const tracker of trackers) {
      tracker(groups, row);
    }
  }
  return groups;
}
