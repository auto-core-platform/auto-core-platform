import { LOCATION_CODE_PATTERN } from '../inventory/dto/create-location.dto.js';
import { normalizeLocationCode } from '../inventory/location-mutation.helpers.js';
import { isWholeNumberUnit } from '../inventory/stock-quantity-unit.js';
import { ImportRowAction, LocationType } from '@prisma/client';
import {
  cell,
  duplicateExternalIdIssue,
  errorRow,
  invalidIssue,
  requiredIssue,
} from './canonical-csv-cell.util.js';
import type {
  DryRunRowResult,
  ImportJobOptions,
  ImportRowIssue,
} from './import.types.js';
import {
  formatMoneyFromCents,
  lineMoneyCentsFromQtyAndUnit,
} from './migration-money.util.js';

export const STOCK_OPENING_ISSUE_CODES = {
  UNKNOWN_PART: 'IMPORT_UNKNOWN_PART',
  UNKNOWN_SITE: 'IMPORT_PART_SITE_UNKNOWN_SITE',
  NEGATIVE_QUANTITY: 'IMPORT_NEGATIVE_QUANTITY',
  DUPLICATE_TUPLE: 'IMPORT_DUPLICATE_STOCK_OPENING_KEY',
  BIN_CREATED: 'IMPORT_BIN_WILL_BE_CREATED',
  BIN_MAPPED_TO_DEFAULT: 'IMPORT_BIN_MAPPED_TO_DEFAULT',
  BIN_UNUSABLE: 'IMPORT_BIN_UNUSABLE',
  BIN_CODE_INVALID: 'IMPORT_BIN_CODE_INVALID',
  COST_DIFFERS: 'IMPORT_OPENING_COST_DIFFERS',
  MOVEMENT_AFTER_OPENING: 'IMPORT_MOVEMENT_AFTER_OPENING',
  STOCK_OUT_OF_BOUNDS: 'IMPORT_STOCK_OUT_OF_BOUNDS',
  CUTOVER_DATE_REQUIRED: 'IMPORT_CUTOVER_DATE_REQUIRED',
  OTHER_CUTOVER_DATE: 'IMPORT_OPENING_OTHER_CUTOVER_DATE',
  QUANTITY_NOT_WHOLE: 'IMPORT_QUANTITY_NOT_WHOLE',
} as const;

/** `quantity_on_hand` is Decimal(10,3): seven integer digits. */
export const MAX_STOCK_MILLIS = 9_999_999_999n;

const QTY_PATTERN = /^(\d{1,7})(?:\.(\d{1,3}))?$/;
const COST_PATTERN = /^(\d{1,8})(?:\.(\d{1,2}))?$/;

const GERMAN_DECIMAL = /^(\d{1,3}(?:\.\d{3})+|\d+),(\d+)$/;

/** "1.234,50" from a German spreadsheet becomes "1234.50"; anything else stays. */
function dotDecimal(raw: string): string {
  const match = GERMAN_DECIMAL.exec(raw);
  return match ? `${match[1].replaceAll('.', '')}.${match[2]}` : raw;
}

const STOCK_LOCATION_TYPES: ReadonlySet<LocationType> = new Set([
  LocationType.bin,
  LocationType.staging_tote,
]);

export type NormalizedStockOpeningRow = {
  external_id: string;
  part_external_id: string;
  site_code: string;
  bin_code: string;
  quantity_millis: bigint;
  unit_cost_cents: bigint;
};

export type StockLocationInfo = {
  id: string;
  type: LocationType;
  deleted: boolean;
};

/** Opening ledger state of one (part, location) for the cutover reference. */
export type StockOpeningState = {
  quantityMillis: bigint;
  /** `cost_basis` of the latest opening posting, 4 decimals. */
  unitCost: string | null;
  /** A non-opening movement was posted after the first opening posting. */
  hasLaterMovement: boolean;
};

export type StockOpeningPlanContext = {
  cutoverDate: string;
  options: ImportJobOptions;
  partIdByExternalId: Map<string, string>;
  partById: Map<string, { sku: string; unit: string }>;
  siteByCode: Map<string, { id: string }>;
  locationsBySite: Map<string, Map<string, StockLocationInfo>>;
  openingByKey: Map<string, StockOpeningState>;
  onHandMillisByKey: Map<string, bigint>;
  /** Other cutover date whose opening of this (part, location) is not balanced. */
  otherOpeningDateByKey: Map<string, string>;
  externalIdSeenInFile: Map<string, number>;
  tupleSeenInFile: Map<string, number>;
};

export function formatMillis(millis: bigint): string {
  const negative = millis < 0n;
  const abs = negative ? -millis : millis;
  const body = `${abs / 1000n}.${(abs % 1000n).toString().padStart(3, '0')}`;
  return negative ? `-${body}` : body;
}

export function parseMillis(value: string): bigint {
  const negative = value.startsWith('-');
  const [whole, frac = ''] = (negative ? value.slice(1) : value).split('.');
  const millis = BigInt(whole) * 1000n + BigInt(frac.padEnd(3, '0') || '0');
  return negative ? -millis : millis;
}

/** Unit cost with 4 decimals, the precision of `InventoryTransaction.cost_basis`. */
export function formatCostBasis(cents: bigint): string {
  return `${formatMoneyFromCents(cents)}00`;
}

export function stockOpeningReference(cutoverDate: string): string {
  return `migration-opening:${cutoverDate}`;
}

export function stateKey(partId: string, locationId: string): string {
  return `${partId}|${locationId}`;
}

function parseQuantity(raw: string, issues: ImportRowIssue[]): bigint | null {
  if (raw === '') {
    issues.push(requiredIssue('quantity'));
    return null;
  }
  if (raw.startsWith('-')) {
    issues.push({
      code: STOCK_OPENING_ISSUE_CODES.NEGATIVE_QUANTITY,
      message: 'quantity must not be negative',
      field: 'quantity',
    });
    return null;
  }
  const value = dotDecimal(raw);
  if (!QTY_PATTERN.test(value)) {
    issues.push(
      invalidIssue(
        'quantity',
        'quantity must be a number with at most 3 decimals',
      ),
    );
    return null;
  }
  return parseMillis(value);
}

function parseUnitCost(raw: string, issues: ImportRowIssue[]): bigint | null {
  if (raw === '') {
    issues.push(requiredIssue('unit_cost'));
    return null;
  }
  const match = COST_PATTERN.exec(dotDecimal(raw));
  if (!match) {
    issues.push(
      invalidIssue(
        'unit_cost',
        'unit_cost must be a non-negative amount with at most 2 decimals',
      ),
    );
    return null;
  }
  return BigInt(match[1]) * 100n + BigInt((match[2] ?? '').padEnd(2, '0'));
}

export function normalizeStockOpeningRow(
  record: Record<string, string>,
  mapping: Record<string, string>,
): { row: NormalizedStockOpeningRow | null; issues: ImportRowIssue[] } {
  const issues: ImportRowIssue[] = [];
  const text = (field: string) => {
    const value = cell(record, mapping, field);
    if (!value) {
      issues.push(requiredIssue(field));
    }
    return value;
  };
  const externalId = text('external_id');
  const partExternalId = text('part_external_id');
  const siteCode = text('site_code');
  const binCode = normalizeLocationCode(text('bin_code'));
  const quantity = parseQuantity(cell(record, mapping, 'quantity'), issues);
  const unitCost = parseUnitCost(cell(record, mapping, 'unit_cost'), issues);
  if (issues.length > 0 || quantity === null || unitCost === null) {
    return { row: null, issues };
  }
  if (quantity > MAX_STOCK_MILLIS) {
    issues.push({
      code: STOCK_OPENING_ISSUE_CODES.STOCK_OUT_OF_BOUNDS,
      message: 'quantity exceeds the stock capacity of 9999999.999',
      field: 'quantity',
    });
    return { row: null, issues };
  }
  return {
    row: {
      external_id: externalId,
      part_external_id: partExternalId,
      site_code: siteCode,
      bin_code: binCode,
      quantity_millis: quantity,
      unit_cost_cents: unitCost,
    },
    issues,
  };
}

type ResolvedLocation = {
  location: StockLocationInfo | null;
  code: string;
  create: boolean;
  warnings: ImportRowIssue[];
  issue?: ImportRowIssue;
};

function usableLocation(
  location: StockLocationInfo,
  code: string,
): ImportRowIssue | undefined {
  if (location.deleted || !STOCK_LOCATION_TYPES.has(location.type)) {
    return {
      code: STOCK_OPENING_ISSUE_CODES.BIN_UNUSABLE,
      message: `Location "${code}" is deleted or cannot hold stock`,
      field: 'bin_code',
    };
  }
  return undefined;
}

function resolveMissingBin(
  row: NormalizedStockOpeningRow,
  siteLocations: Map<string, StockLocationInfo>,
  options: ImportJobOptions,
): ResolvedLocation {
  if (options.missing_bin_mode !== 'default_location') {
    if (!LOCATION_CODE_PATTERN.test(row.bin_code)) {
      // AUT-2565: a bin that would be created must have a scannable code (A-Z, 0-9, "-").
      return {
        location: null,
        code: row.bin_code,
        create: false,
        warnings: [],
        issue: {
          code: STOCK_OPENING_ISSUE_CODES.BIN_CODE_INVALID,
          message: `Bin code "${row.bin_code}" may only contain A-Z, 0-9 and "-"; the bin is not created`,
          field: 'bin_code',
        },
      };
    }
    return {
      location: null,
      code: row.bin_code,
      create: true,
      warnings: [
        {
          code: STOCK_OPENING_ISSUE_CODES.BIN_CREATED,
          message: `Bin "${row.bin_code}" does not exist and will be created`,
          field: 'bin_code',
        },
      ],
    };
  }
  const code = normalizeLocationCode(options.default_location_code ?? '');
  const fallback = siteLocations.get(code);
  const issue = fallback
    ? usableLocation(fallback, code)
    : {
        code: STOCK_OPENING_ISSUE_CODES.BIN_UNUSABLE,
        message: `Default location "${code}" not found on site "${row.site_code}"`,
        field: 'bin_code',
      };
  return {
    location: fallback ?? null,
    code,
    create: false,
    issue,
    warnings: [
      {
        code: STOCK_OPENING_ISSUE_CODES.BIN_MAPPED_TO_DEFAULT,
        message: `Bin "${row.bin_code}" does not exist; mapped to "${code}"`,
        field: 'bin_code',
      },
    ],
  };
}

function resolveLocation(
  row: NormalizedStockOpeningRow,
  siteLocations: Map<string, StockLocationInfo>,
  options: ImportJobOptions,
): ResolvedLocation {
  const found = siteLocations.get(row.bin_code);
  if (!found) {
    return resolveMissingBin(row, siteLocations, options);
  }
  return {
    location: found,
    code: row.bin_code,
    create: false,
    warnings: [],
    issue: usableLocation(found, row.bin_code),
  };
}

type Valuation = {
  quantity: string;
  unitCost: string;
  lineValue: string;
};

function valuation(row: NormalizedStockOpeningRow): Valuation {
  const quantity = formatMillis(row.quantity_millis);
  const unitCost = formatMoneyFromCents(row.unit_cost_cents);
  return {
    quantity,
    unitCost,
    lineValue: formatMoneyFromCents(
      lineMoneyCentsFromQtyAndUnit(quantity, unitCost),
    ),
  };
}

function blocked(
  rowNo: number,
  row: NormalizedStockOpeningRow,
  code: string,
  message: string,
  field: string,
  warnings: ImportRowIssue[] = [],
): DryRunRowResult {
  return errorRow(rowNo, row.external_id, [{ code, message, field }], warnings);
}

type PlanScope = {
  rowNo: number;
  row: NormalizedStockOpeningRow;
  partId: string;
  siteId: string;
  location: ResolvedLocation;
  ctx: StockOpeningPlanContext;
};

function rowAction(
  delta: bigint,
  state: StockOpeningState | undefined,
): ImportRowAction {
  if (delta === 0n) {
    return ImportRowAction.SKIP;
  }
  return state ? ImportRowAction.UPDATE : ImportRowAction.CREATE;
}

function costIssue(
  row: NormalizedStockOpeningRow,
  state: StockOpeningState | undefined,
): ImportRowIssue | null {
  if (!state || state.unitCost === formatCostBasis(row.unit_cost_cents)) {
    return null;
  }
  return {
    code: STOCK_OPENING_ISSUE_CODES.COST_DIFFERS,
    message:
      'unit_cost differs from the posted opening balance; reconcile it explicitly',
    field: 'unit_cost',
  };
}

function movementIssue(
  state: StockOpeningState | undefined,
  delta: bigint,
): ImportRowIssue | null {
  if (!state?.hasLaterMovement || delta === 0n) {
    return null;
  }
  return {
    code: STOCK_OPENING_ISSUE_CODES.MOVEMENT_AFTER_OPENING,
    message:
      'Stock moved after the opening balance; the delta cannot be posted',
    field: 'quantity',
  };
}

function capacityIssue(scope: PlanScope, delta: bigint): ImportRowIssue | null {
  const key = stateKey(scope.partId, scope.location.location?.id ?? '');
  const target = (scope.ctx.onHandMillisByKey.get(key) ?? 0n) + delta;
  if (target >= 0n && target <= MAX_STOCK_MILLIS) {
    return null;
  }
  return {
    code: STOCK_OPENING_ISSUE_CODES.STOCK_OUT_OF_BOUNDS,
    message: 'Resulting stock is outside 0 to 9999999.999',
    field: 'quantity',
  };
}

/** Mirrors the apply-time rule: piece-counted items take whole quantities only. */
function wholeUnitIssue(
  scope: PlanScope,
  delta: bigint,
): ImportRowIssue | null {
  const part = scope.ctx.partById.get(scope.partId);
  const millis = scope.row.quantity_millis;
  if (delta === 0n || millis % 1000n === 0n || !isWholeNumberUnit(part?.unit)) {
    return null;
  }
  const params = {
    row: String(scope.rowNo),
    sku: part?.sku ?? scope.row.part_external_id,
    unit: part?.unit ?? 'pcs',
    quantity: formatMillis(millis).replace(/0+$/, ''),
  };
  return {
    code: STOCK_OPENING_ISSUE_CODES.QUANTITY_NOT_WHOLE,
    message: `Row ${params.row}, SKU ${params.sku}: quantity ${params.quantity} is not a whole number, but unit "${params.unit}" is counted in whole pieces`,
    field: 'quantity',
    params,
  };
}

export function otherDateIssue(date: string): ImportRowIssue {
  return {
    code: STOCK_OPENING_ISSUE_CODES.OTHER_CUTOVER_DATE,
    message: `An opening stock of ${date} exists for this part and location; book it out first`,
    params: { date },
  };
}

function earlierOpeningIssue(scope: PlanScope): ImportRowIssue | null {
  const key = stateKey(scope.partId, scope.location.location?.id ?? '');
  const date = scope.ctx.otherOpeningDateByKey.get(key);
  return date === undefined ? null : otherDateIssue(date);
}

/** The first reason the target cannot be posted against the current ledger, if any. */
function ledgerIssue(
  scope: PlanScope,
  state: StockOpeningState | undefined,
  delta: bigint,
): ImportRowIssue | null {
  return (
    earlierOpeningIssue(scope) ??
    wholeUnitIssue(scope, delta) ??
    costIssue(scope.row, state) ??
    movementIssue(state, delta) ??
    capacityIssue(scope, delta)
  );
}

function planAgainstLedger(scope: PlanScope): DryRunRowResult {
  const { rowNo, row, partId, siteId, location, ctx } = scope;
  const locationId = location.location?.id ?? null;
  const state = locationId
    ? ctx.openingByKey.get(stateKey(partId, locationId))
    : undefined;
  const existing = state?.quantityMillis ?? 0n;
  const delta = row.quantity_millis - existing;
  const issue = ledgerIssue(scope, state, delta);
  if (issue) {
    return errorRow(rowNo, row.external_id, [issue], location.warnings);
  }
  const values = valuation(row);
  return {
    row_no: rowNo,
    external_id: row.external_id,
    action: rowAction(delta, state),
    entity_id: partId,
    errors: [],
    warnings: location.warnings,
    normalized: {
      external_id: row.external_id,
      part_id: partId,
      site_id: siteId,
      location_id: locationId,
      location_code: location.code,
      create_bin: location.create,
      cutover_date: ctx.cutoverDate,
      quantity: values.quantity,
      unit_cost: values.unitCost,
      line_value: values.lineValue,
      existing_quantity: formatMillis(existing),
      delta: formatMillis(delta),
    },
  };
}

function resolveReferences(
  rowNo: number,
  row: NormalizedStockOpeningRow,
  ctx: StockOpeningPlanContext,
): DryRunRowResult | PlanScope {
  const partId = ctx.partIdByExternalId.get(row.part_external_id);
  if (!partId) {
    return blocked(
      rowNo,
      row,
      STOCK_OPENING_ISSUE_CODES.UNKNOWN_PART,
      `Unknown part "${row.part_external_id}"`,
      'part_external_id',
    );
  }
  const site = ctx.siteByCode.get(row.site_code);
  if (!site) {
    return blocked(
      rowNo,
      row,
      STOCK_OPENING_ISSUE_CODES.UNKNOWN_SITE,
      `Unknown or inactive site "${row.site_code}"`,
      'site_code',
    );
  }
  const location = resolveLocation(
    row,
    ctx.locationsBySite.get(site.id) ?? new Map<string, StockLocationInfo>(),
    ctx.options,
  );
  if (location.issue) {
    return errorRow(rowNo, row.external_id, [location.issue]);
  }
  return { rowNo, row, partId, siteId: site.id, location, ctx };
}

function duplicateTupleIssue(
  scope: PlanScope,
  firstSeen: number | undefined,
): DryRunRowResult | null {
  if (firstSeen === undefined) {
    return null;
  }
  return blocked(
    scope.rowNo,
    scope.row,
    STOCK_OPENING_ISSUE_CODES.DUPLICATE_TUPLE,
    `Part, site and bin repeat row ${firstSeen}`,
    'bin_code',
  );
}

/** Plans one opening row: resolves references, then diffs the target against the posted opening. */
export function planStockOpeningRow(
  rowNo: number,
  record: Record<string, string>,
  mapping: Record<string, string>,
  ctx: StockOpeningPlanContext,
): DryRunRowResult {
  const { row, issues } = normalizeStockOpeningRow(record, mapping);
  if (!ctx.cutoverDate) {
    return errorRow(rowNo, cell(record, mapping, 'external_id') || null, [
      {
        code: STOCK_OPENING_ISSUE_CODES.CUTOVER_DATE_REQUIRED,
        message: 'cutover_date is required for an opening stock import',
      },
    ]);
  }
  if (!row) {
    return errorRow(
      rowNo,
      cell(record, mapping, 'external_id') || null,
      issues,
    );
  }
  const duplicateId = duplicateExternalIdIssue(
    ctx.externalIdSeenInFile,
    row.external_id,
    rowNo,
  );
  if (duplicateId) {
    return errorRow(rowNo, row.external_id, [duplicateId]);
  }
  const scope = resolveReferences(rowNo, row, ctx);
  if ('action' in scope) {
    return scope;
  }
  const tupleKey = `${scope.partId}|${scope.siteId}|${scope.location.location?.id ?? `new:${scope.location.code}`}`;
  const firstSeen = ctx.tupleSeenInFile.get(tupleKey);
  ctx.tupleSeenInFile.set(tupleKey, firstSeen ?? rowNo);
  return duplicateTupleIssue(scope, firstSeen) ?? planAgainstLedger(scope);
}
