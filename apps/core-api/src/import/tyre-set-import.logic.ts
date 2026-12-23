import { normalizeLocationCode } from '../inventory/location-mutation.helpers.js';
import {
  ImportRowAction,
  TyreRimType,
  TyreSeason,
  TyreSetStatus,
} from '@prisma/client';
import {
  CANONICAL_ROW_ISSUE_CODES,
  cell,
  errorRow,
  invalidIssue,
  optionalDay,
  prepareCanonicalRow,
  requiredIssue,
  type PreparedBase,
} from './canonical-csv-cell.util.js';
import {
  normalizeImportRimType,
  normalizeImportSeason,
  normalizeImportTyreStatus,
  toIsoDayText,
} from './import-german-values.js';
import {
  isValidDotCode,
  readPositionsText,
} from './tyre-set-import.columns.js';
import { IMPORT_ERROR_CODES } from './import.constants.js';
import type {
  DryRunRowResult,
  ImportJobOptions,
  ImportRowIssue,
} from './import.types.js';

export const TYRE_SET_ISSUE_CODES = {
  UNKNOWN_SITE: IMPORT_ERROR_CODES.TYRE_UNKNOWN_SITE,
  UNKNOWN_BIN: IMPORT_ERROR_CODES.TYRE_UNKNOWN_BIN,
  AMBIGUOUS_BIN: IMPORT_ERROR_CODES.TYRE_AMBIGUOUS_BIN,
  BIN_LABEL_ONLY: IMPORT_ERROR_CODES.TYRE_BIN_LABEL_ONLY,
  INCOMPLETE_DATA: IMPORT_ERROR_CODES.TYRE_INCOMPLETE_DATA,
  MIXED_SEASONS: IMPORT_ERROR_CODES.TYRE_MIXED_SEASONS,
  RETURNED_HISTORY_DISABLED: IMPORT_ERROR_CODES.TYRE_RETURNED_HISTORY_DISABLED,
  RETURNED_OLDER_THAN_12_MONTHS:
    IMPORT_ERROR_CODES.TYRE_RETURNED_OLDER_THAN_12_MONTHS,
  STATUS_NOT_IN_SCOPE: IMPORT_ERROR_CODES.TYRE_STATUS_NOT_IN_SCOPE,
} as const;

export type TyreSetCsvRow = { rowNo: number; record: Record<string, string> };
export type TyreSetSiteInfo = { id: string; code: string };
export type TyreSetLocationInfo = {
  id: string;
  site_id: string;
  code: string;
  name: string;
};
export type TyreSetVehicleInfo = { id: string; customer_id: string | null };

export type TyreSetPlanContext = {
  customerIdByExternalId: Map<string, string>;
  vehicleByExternalId: Map<string, TyreSetVehicleInfo>;
  siteByCode: Map<string, TyreSetSiteInfo>;
  locationsBySiteId: Map<string, TyreSetLocationInfo[]>;
  tyreSetIdByExternalId: Map<string, string>;
  options: ImportJobOptions;
  today: string;
};

const VALID_SEASONS = new Set<string>(Object.values(TyreSeason));
const VALID_RIM_TYPES = new Set<string>(Object.values(TyreRimType));
const VALID_STATUSES = new Set<string>([
  TyreSetStatus.IN_STORAGE,
  TyreSetStatus.ON_VEHICLE,
  TyreSetStatus.RETURNED,
  TyreSetStatus.DISPOSED,
]);
const ALLOWED_POSITIONS = new Set([
  'FL',
  'FR',
  'RL',
  'RR',
  'SPARE_1',
  'SPARE_2',
]);
/** Every position object carries exactly these properties; JSON null means unknown. */
const POSITION_FIELDS = [
  'brand',
  'model',
  'dimension',
  'dot_code',
  'tread_depth_mm',
] as const;
const ALLOWED_POS_FIELDS = new Set<string>(POSITION_FIELDS);
/** Decimal string with exactly two fraction digits, no sign or exponent. */
const TREAD_DEPTH_PATTERN = /^\d{1,2}\.\d{2}$/;

type TyrePositionSnapshot = {
  brand: string | null;
  model: string | null;
  dimension: string | null;
  dot_code: string | null;
  tread_depth_mm: number | null;
};

type ParsedPositions = {
  treadDepths: Record<string, number> | null;
  dotCodes: string[];
  positions: Record<string, TyrePositionSnapshot> | null;
};

type CommonTyreFacts = {
  brand: string | null;
  model: string | null;
  dimension: string | null;
};

type NormalizedTyreSetRow = {
  external_id: string;
  customer_external_id: string;
  vehicle_external_id: string | null;
  site_code: string;
  bin_code: string | null;
  bin_label: string | null;
  label: string;
  season: TyreSeason;
  tyre_count: number;
  rim_type: TyreRimType;
  brand: string | null;
  model: string | null;
  dimension: string | null;
  dot_codes: string[];
  tread_depth_mm_json: Record<string, number> | null;
  positions_json: Record<string, TyrePositionSnapshot> | null;
  condition_notes: string | null;
  status: TyreSetStatus;
  stored_since: string | null;
  last_change_on: string | null;
  planned_swap_on: string | null;
  hasMixedSeasons: boolean;
};

type PreparedTyreSet = PreparedBase<NormalizedTyreSetRow> & {
  customerId?: string;
  siteId?: string;
  locationId?: string | null;
  resolvedBinLabel?: string | null;
};

function requireText(
  record: Record<string, string>,
  mapping: Record<string, string>,
  field: string,
  issues: ImportRowIssue[],
): string {
  const value = cell(record, mapping, field);
  if (!value) issues.push(requiredIssue(field));
  return value;
}

function normalizedBinCode(code: string | null): string | null {
  return code ? normalizeLocationCode(code) : null;
}

function optionalText(
  record: Record<string, string>,
  mapping: Record<string, string>,
  field: string,
): string | null {
  return cell(record, mapping, field) || null;
}

function parseEnum<T extends string>(
  raw: string,
  field: string,
  allowed: Set<string>,
  issues: ImportRowIssue[],
): T {
  if (!raw) {
    issues.push(requiredIssue(field));
    return '' as T;
  }
  if (!allowed.has(raw)) {
    issues.push(
      invalidIssue(field, `${field} must be one of ${[...allowed].join(', ')}`),
    );
    return '' as T;
  }
  return raw as T;
}

function parseTyreCount(raw: string, issues: ImportRowIssue[]): number {
  if (!raw) {
    issues.push(requiredIssue('tyre_count'));
    return 0;
  }
  const count = /^[1-6]$/.test(raw) ? Number(raw) : Number.NaN;
  if (Number.isNaN(count)) {
    issues.push(invalidIssue('tyre_count', 'tyre_count must be 1..6'));
    return 0;
  }
  return count;
}

function parseDotCode(
  raw: unknown,
  cutoffYear: number,
  issues: ImportRowIssue[],
): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string' || !/^\d{4}$/.test(raw)) {
    issues.push(
      invalidIssue('positions_json', 'dot_code must be 4 digits (WWYY)'),
    );
    return null;
  }
  if (!isValidDotCode(raw, cutoffYear)) {
    issues.push(invalidIssue('positions_json', `Invalid dot_code "${raw}"`));
    return null;
  }
  return raw;
}

function parseTreadDepth(
  raw: unknown,
  issues: ImportRowIssue[],
): number | null {
  // A missing property is reported by checkPositionKeys.
  if (raw === null || raw === undefined) return null;
  const num =
    typeof raw === 'string' && TREAD_DEPTH_PATTERN.test(raw)
      ? Number(raw)
      : Number.NaN;
  if (Number.isNaN(num) || num > 20) {
    issues.push(
      invalidIssue(
        'positions_json',
        'tread_depth_mm must be between 0.00 and 20.00',
      ),
    );
    return null;
  }
  return num;
}

function checkPositionKeys(
  posKey: string,
  obj: Record<string, unknown>,
  issues: ImportRowIssue[],
): void {
  for (const key of Object.keys(obj)) {
    if (!ALLOWED_POS_FIELDS.has(key)) {
      issues.push(
        invalidIssue(
          'positions_json',
          `Unknown property "${key}" in ${posKey}`,
        ),
      );
    }
  }
  for (const key of POSITION_FIELDS) {
    if (!(key in obj)) {
      issues.push(
        invalidIssue(
          'positions_json',
          `${posKey}.${key} is required (use null when unknown)`,
        ),
      );
    }
  }
}

function checkPositionCommonMatches(
  posKey: string,
  obj: Record<string, unknown>,
  common: CommonTyreFacts,
  issues: ImportRowIssue[],
): void {
  for (const field of ['brand', 'model', 'dimension'] as const) {
    const val = obj[field];
    if (val === null || val === undefined) continue;
    if (typeof val !== 'string' || val.trim() === '') {
      issues.push(
        invalidIssue(
          'positions_json',
          `${posKey}.${field} must be a nonempty string or null`,
        ),
      );
    } else if (common[field] && val !== common[field]) {
      issues.push(
        invalidIssue(
          'positions_json',
          `${posKey}.${field} conflicts with common ${field}`,
        ),
      );
    }
  }
}

function validatePositionEntry(
  posKey: string,
  entry: unknown,
  common: CommonTyreFacts,
  cutoffYear: number,
  issues: ImportRowIssue[],
  acc: {
    treadDepths: Record<string, number>;
    dotCodes: string[];
    positions: Record<string, TyrePositionSnapshot>;
  },
): void {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    issues.push(
      invalidIssue('positions_json', `Position ${posKey} must be an object`),
    );
    return;
  }
  const obj = entry as Record<string, unknown>;
  checkPositionKeys(posKey, obj, issues);
  checkPositionCommonMatches(posKey, obj, common, issues);

  const dot = parseDotCode(obj.dot_code, cutoffYear, issues);
  if (dot) acc.dotCodes.push(dot);

  const depth = parseTreadDepth(obj.tread_depth_mm, issues);
  if (depth !== null) acc.treadDepths[posKey] = depth;

  acc.positions[posKey] = {
    brand: typeof obj.brand === 'string' ? obj.brand : null,
    model: typeof obj.model === 'string' ? obj.model : null,
    dimension: typeof obj.dimension === 'string' ? obj.dimension : null,
    dot_code: dot,
    tread_depth_mm: depth,
  };
}

function endOfJsonString(raw: string, start: number): number {
  let index = start + 1;
  while (raw[index] !== '"') {
    index += raw[index] === '\\' ? 2 : 1;
  }
  return index;
}

function nextNonSpaceChar(raw: string, from: number): string | undefined {
  let index = from;
  while (index < raw.length && /\s/.test(raw[index])) index++;
  return raw[index];
}

/**
 * Returns a key that occurs twice in one object of already-parsed JSON, or null.
 * JSON.parse keeps only the last duplicate, so the earlier position would be lost silently.
 */
function findDuplicateJsonKey(raw: string): string | null {
  const scopes: Array<Set<string> | null> = [];
  for (let index = 0; index < raw.length; index++) {
    const char = raw[index];
    if (char === '{') scopes.push(new Set());
    else if (char === '[') scopes.push(null);
    else if (char === '}' || char === ']') scopes.pop();
    else if (char === '"') {
      const end = endOfJsonString(raw, index);
      const scope = scopes[scopes.length - 1];
      if (scope && nextNonSpaceChar(raw, end + 1) === ':') {
        const key = JSON.parse(raw.slice(index, end + 1)) as string;
        if (scope.has(key)) return key;
        scope.add(key);
      }
      index = end;
    }
  }
  return null;
}

function parseRawPositionsObject(
  raw: string,
  tyreCount: number,
  issues: ImportRowIssue[],
): Array<[string, unknown]> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    issues.push(
      invalidIssue('positions_json', 'positions_json is invalid JSON'),
    );
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    issues.push(
      invalidIssue('positions_json', 'positions_json must be a JSON object'),
    );
    return null;
  }
  const duplicateKey = findDuplicateJsonKey(raw);
  if (duplicateKey !== null) {
    issues.push(
      invalidIssue(
        'positions_json',
        `positions_json repeats the key "${duplicateKey}"`,
      ),
    );
    return null;
  }
  const entries = Object.entries(parsed as Record<string, unknown>);
  if (entries.length === 0 || (tyreCount > 0 && entries.length > tyreCount)) {
    issues.push(
      invalidIssue(
        'positions_json',
        'positions_json key count must be 1..tyre_count',
      ),
    );
    return null;
  }
  return entries;
}

function parsePositionsJson(
  raw: string,
  tyreCount: number,
  common: CommonTyreFacts,
  cutoffYear: number,
  issues: ImportRowIssue[],
): ParsedPositions {
  const entries = raw ? parseRawPositionsObject(raw, tyreCount, issues) : null;
  if (!entries) {
    return { treadDepths: null, dotCodes: [], positions: null };
  }
  const acc = {
    treadDepths: {} as Record<string, number>,
    dotCodes: [] as string[],
    positions: {} as Record<string, TyrePositionSnapshot>,
  };
  for (const [posKey, entry] of entries) {
    if (!ALLOWED_POSITIONS.has(posKey)) {
      issues.push(
        invalidIssue('positions_json', `Unknown position "${posKey}"`),
      );
      continue;
    }
    validatePositionEntry(posKey, entry, common, cutoffYear, issues, acc);
  }
  return {
    treadDepths:
      Object.keys(acc.treadDepths).length > 0 ? acc.treadDepths : null,
    dotCodes: [...new Set(acc.dotCodes)],
    positions: Object.keys(acc.positions).length > 0 ? acc.positions : null,
  };
}

/** Subtracts 12 calendar months from `YYYY-MM-DD`, clamping at month-end. */
export function subtractTwelveCalendarMonths(isoDay: string): string {
  const year = Number(isoDay.slice(0, 4)) - 1;
  const month = Number(isoDay.slice(5, 7));
  const day = Number(isoDay.slice(8, 10));
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const clampedDay = Math.min(day, maxDay);
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

function checkTyreSetDates(
  stored_since: string | null,
  last_change_on: string | null,
  cutoff: string,
  issues: ImportRowIssue[],
): void {
  if (stored_since && stored_since > cutoff) {
    issues.push(
      invalidIssue('stored_since', `stored_since cannot be after ${cutoff}`),
    );
  }
  if (last_change_on && last_change_on > cutoff) {
    issues.push(
      invalidIssue(
        'last_change_on',
        `last_change_on cannot be after ${cutoff}`,
      ),
    );
  }
  if (stored_since && last_change_on && stored_since > last_change_on) {
    issues.push(
      invalidIssue(
        'stored_since',
        'stored_since cannot be after last_change_on',
      ),
    );
  }
}

function normalizeTyreSetRecord(
  record: Record<string, string>,
  mapping: Record<string, string>,
  cutoff: string,
): { row: NormalizedTyreSetRow | null; issues: ImportRowIssue[] } {
  const issues: ImportRowIssue[] = [];
  const external_id = requireText(record, mapping, 'external_id', issues);
  const customer_external_id = requireText(
    record,
    mapping,
    'customer_external_id',
    issues,
  );
  const site_code = requireText(record, mapping, 'site_code', issues);
  const label = requireText(record, mapping, 'label', issues);
  const season = parseEnum<TyreSeason>(
    normalizeImportSeason(cell(record, mapping, 'season')),
    'season',
    VALID_SEASONS,
    issues,
  );
  const tyre_count = parseTyreCount(
    cell(record, mapping, 'tyre_count'),
    issues,
  );
  const rim_type = parseEnum<TyreRimType>(
    normalizeImportRimType(cell(record, mapping, 'rim_type')),
    'rim_type',
    VALID_RIM_TYPES,
    issues,
  );
  const status = parseEnum<TyreSetStatus>(
    normalizeImportTyreStatus(cell(record, mapping, 'status')),
    'status',
    VALID_STATUSES,
    issues,
  );
  const stored_since = optionalDay(
    toIsoDayText(cell(record, mapping, 'stored_since')),
    'stored_since',
    issues,
  );
  const last_change_on = optionalDay(
    toIsoDayText(cell(record, mapping, 'last_change_on')),
    'last_change_on',
    issues,
  );
  const planned_swap_on = optionalDay(
    toIsoDayText(cell(record, mapping, 'planned_swap_on')),
    'planned_swap_on',
    issues,
  );
  checkTyreSetDates(stored_since, last_change_on, cutoff, issues);

  const brand = optionalText(record, mapping, 'brand');
  const model = optionalText(record, mapping, 'model');
  const dimension = optionalText(record, mapping, 'dimension');
  const condition_notes = optionalText(record, mapping, 'condition_notes');
  const positions = parsePositionsJson(
    readPositionsText(record, mapping, Number(cutoff.slice(0, 4)), issues),
    tyre_count,
    { brand, model, dimension },
    Number(cutoff.slice(0, 4)),
    issues,
  );
  // A mixed-season observation lives in condition_notes (spec); season stays one TyreSeason.
  const notesIndicateMixed =
    condition_notes !== null &&
    /mixed\s*season|mischbereifung/i.test(condition_notes);

  if (issues.length > 0) return { row: null, issues };

  return {
    row: {
      external_id,
      customer_external_id,
      vehicle_external_id: optionalText(record, mapping, 'vehicle_external_id'),
      site_code,
      bin_code: normalizedBinCode(optionalText(record, mapping, 'bin_code')),
      bin_label: optionalText(record, mapping, 'bin_label'),
      label,
      season,
      tyre_count,
      rim_type,
      brand,
      model,
      dimension,
      dot_codes: positions.dotCodes,
      tread_depth_mm_json: positions.treadDepths,
      positions_json: positions.positions,
      condition_notes,
      status,
      stored_since,
      last_change_on,
      planned_swap_on,
      hasMixedSeasons: notesIndicateMixed,
    },
    issues,
  };
}

function incompleteIssue(field: string, message: string): ImportRowIssue {
  return { code: TYRE_SET_ISSUE_CODES.INCOMPLETE_DATA, message, field };
}

function incompletePositionWarnings(
  row: NormalizedTyreSetRow,
): ImportRowIssue[] {
  const positions = Object.entries(row.positions_json ?? {});
  const warnings: ImportRowIssue[] = [];
  if (positions.length < row.tyre_count) {
    warnings.push(
      incompleteIssue(
        'positions_json',
        `Positional detail covers ${positions.length} of ${row.tyre_count} tyres`,
      ),
    );
  }
  if (positions.length === 0) return warnings;
  for (const [posKey, snapshot] of positions) {
    if (Object.values(snapshot).every((value) => value === null)) {
      warnings.push(
        incompleteIssue('positions_json', `${posKey} has no observed facts`),
      );
    }
  }
  if (row.dot_codes.length === 0) {
    warnings.push(
      incompleteIssue(
        'positions_json',
        'dot_code is unknown for every position',
      ),
    );
  }
  if (row.tread_depth_mm_json === null) {
    warnings.push(
      incompleteIssue(
        'positions_json',
        'tread_depth_mm is unknown for every position',
      ),
    );
  }
  return warnings;
}

/** Field-specific warnings for unknown facts on an IN_STORAGE row; never invents a value. */
function incompleteDataWarnings(row: NormalizedTyreSetRow): ImportRowIssue[] {
  if (row.status !== TyreSetStatus.IN_STORAGE) return [];
  const positions = Object.values(row.positions_json ?? {});
  const warnings: ImportRowIssue[] = [];
  for (const field of ['brand', 'model', 'dimension'] as const) {
    if (!row[field] && positions.every((pos) => pos[field] === null)) {
      warnings.push(incompleteIssue(field, `${field} is unknown`));
    }
  }
  warnings.push(...incompletePositionWarnings(row));
  for (const field of ['stored_since', 'last_change_on'] as const) {
    if (!row[field]) {
      warnings.push(incompleteIssue(field, `${field} is unknown`));
    }
  }
  return warnings;
}

function binsOutsideStorage(row: NormalizedTyreSetRow): ImportRowIssue[] {
  const issues: ImportRowIssue[] = [];
  if (row.bin_code) {
    issues.push(
      invalidIssue('bin_code', 'bin_code must be blank when not IN_STORAGE'),
    );
  }
  if (row.bin_label) {
    issues.push(
      invalidIssue('bin_label', 'bin_label must be blank when not IN_STORAGE'),
    );
  }
  return issues;
}

function resolveLocation(
  prepared: PreparedTyreSet,
  row: NormalizedTyreSetRow,
  siteId: string,
  ctx: TyreSetPlanContext,
): void {
  if (row.status !== TyreSetStatus.IN_STORAGE) {
    prepared.issues.push(...binsOutsideStorage(row));
    prepared.locationId = null;
    prepared.resolvedBinLabel = null;
    return;
  }

  const siteLocations = ctx.locationsBySiteId.get(siteId) ?? [];
  if (row.bin_code) {
    const matched = siteLocations.find((loc) => loc.code === row.bin_code);
    if (!matched) {
      prepared.issues.push({
        code: TYRE_SET_ISSUE_CODES.UNKNOWN_BIN,
        message: `StorageLocation "${row.bin_code}" not found on site "${row.site_code}"`,
        field: 'bin_code',
      });
      return;
    }
    prepared.locationId = matched.id;
    prepared.resolvedBinLabel = row.bin_label;
    return;
  }

  if (row.bin_label) {
    const matches = siteLocations.filter(
      (loc) => loc.code === row.bin_label || loc.name === row.bin_label,
    );
    if (matches.length > 1) {
      prepared.issues.push({
        code: TYRE_SET_ISSUE_CODES.AMBIGUOUS_BIN,
        message: `StorageLocation "${row.bin_label}" matches more than one location on site "${row.site_code}"`,
        field: 'bin_label',
      });
      return;
    }
    const matched = matches[0];
    if (matched) {
      prepared.locationId = matched.id;
      prepared.resolvedBinLabel = row.bin_label;
      return;
    }
    if (ctx.options.allow_bin_label_only === false) {
      prepared.issues.push({
        code: TYRE_SET_ISSUE_CODES.UNKNOWN_BIN,
        message: `StorageLocation matching "${row.bin_label}" not found on site`,
        field: 'bin_label',
      });
      return;
    }
    prepared.locationId = null;
    prepared.resolvedBinLabel = row.bin_label;
    prepared.warnings.push({
      code: TYRE_SET_ISSUE_CODES.BIN_LABEL_ONLY,
      message: 'No matching StorageLocation found; keeping bin_label',
      field: 'bin_label',
    });
    return;
  }

  prepared.issues.push(requiredIssue('bin_code'));
}

function resolveStatusScope(
  prepared: PreparedTyreSet,
  row: NormalizedTyreSetRow,
  ctx: TyreSetPlanContext,
  cutoff: string,
): boolean {
  if (row.status === TyreSetStatus.IN_STORAGE) return true;

  if (row.status !== TyreSetStatus.RETURNED) {
    prepared.issues.push({
      code: TYRE_SET_ISSUE_CODES.STATUS_NOT_IN_SCOPE,
      message: `Status ${row.status} is not in import scope`,
      field: 'status',
    });
    return false;
  }
  if (!ctx.options.include_returned_history) {
    prepared.action = ImportRowAction.SKIP;
    prepared.warnings.push({
      code: TYRE_SET_ISSUE_CODES.RETURNED_HISTORY_DISABLED,
      message: 'RETURNED set skipped because returned history option is off',
      field: 'status',
    });
    return false;
  }
  const minDay = subtractTwelveCalendarMonths(cutoff);
  const changedOn = row.last_change_on;
  if (!changedOn || changedOn < minDay || changedOn > cutoff) {
    prepared.action = ImportRowAction.SKIP;
    prepared.warnings.push({
      code: TYRE_SET_ISSUE_CODES.RETURNED_OLDER_THAN_12_MONTHS,
      message:
        'RETURNED set is imported only when last_change_on is within the last 12 months',
      field: 'last_change_on',
    });
    return false;
  }
  return true;
}

function resolveCustomerAndVehicle(
  prepared: PreparedTyreSet,
  row: NormalizedTyreSetRow,
  ctx: TyreSetPlanContext,
): void {
  const customerId = ctx.customerIdByExternalId.get(row.customer_external_id);
  if (!customerId) {
    prepared.issues.push({
      code: CANONICAL_ROW_ISSUE_CODES.UNKNOWN_CUSTOMER,
      message: `Unknown customer "${row.customer_external_id}"`,
      field: 'customer_external_id',
    });
  } else {
    prepared.customerId = customerId;
  }

  if (!row.vehicle_external_id) return;
  const vehicle = ctx.vehicleByExternalId.get(row.vehicle_external_id);
  if (!vehicle) {
    prepared.issues.push({
      code: CANONICAL_ROW_ISSUE_CODES.UNKNOWN_VEHICLE,
      message: `Unknown vehicle "${row.vehicle_external_id}"`,
      field: 'vehicle_external_id',
    });
  } else if (
    customerId &&
    vehicle.customer_id &&
    vehicle.customer_id !== customerId
  ) {
    prepared.issues.push(
      invalidIssue(
        'vehicle_external_id',
        'Vehicle belongs to a different customer',
      ),
    );
  } else {
    prepared.vehicleId = vehicle.id;
  }
}

function resolveTyreSetReferences(
  prepared: PreparedTyreSet,
  ctx: TyreSetPlanContext,
  cutoff: string,
): void {
  const row = prepared.row;
  if (!row) return;

  if (row.hasMixedSeasons) {
    prepared.warnings.push({
      code: TYRE_SET_ISSUE_CODES.MIXED_SEASONS,
      message: 'Mixed seasons detected in tyre set',
      field: 'season',
    });
  }

  const existingId = ctx.tyreSetIdByExternalId.get(row.external_id);
  if (existingId) {
    prepared.action = ImportRowAction.SKIP;
    prepared.entityId = existingId;
    return;
  }

  if (!resolveStatusScope(prepared, row, ctx, cutoff)) return;
  prepared.warnings.push(...incompleteDataWarnings(row));

  resolveCustomerAndVehicle(prepared, row, ctx);

  const site = ctx.siteByCode.get(row.site_code);
  if (!site) {
    prepared.issues.push({
      code: TYRE_SET_ISSUE_CODES.UNKNOWN_SITE,
      message: `Unknown or inactive site "${row.site_code}"`,
      field: 'site_code',
    });
    return;
  }
  prepared.siteId = site.id;
  resolveLocation(prepared, row, site.id, ctx);
}

/** Plans every tyre set row of an upload in file order. */
export function planTyreSetRows(
  rows: TyreSetCsvRow[],
  mapping: Record<string, string>,
  ctx: TyreSetPlanContext,
): DryRunRowResult[] {
  const cutoff = ctx.options.cutover_date ?? ctx.today;
  const seenExternalIds = new Map<string, number>();

  return rows.map((csv) => {
    const prepared = prepareCanonicalRow(
      csv,
      mapping,
      (record) => normalizeTyreSetRecord(record, mapping, cutoff),
      seenExternalIds,
      (p) => resolveTyreSetReferences(p as PreparedTyreSet, ctx, cutoff),
    ) as PreparedTyreSet;

    if (prepared.issues.length > 0 || !prepared.row) {
      return errorRow(
        prepared.rowNo,
        prepared.externalId,
        prepared.issues,
        prepared.warnings,
      );
    }

    if (prepared.action === ImportRowAction.SKIP) {
      return {
        row_no: prepared.rowNo,
        external_id: prepared.externalId,
        action: ImportRowAction.SKIP,
        entity_id: prepared.entityId,
        errors: [],
        warnings: prepared.warnings,
        normalized: null,
      };
    }

    const row = prepared.row;
    return {
      row_no: prepared.rowNo,
      external_id: prepared.externalId,
      action: ImportRowAction.CREATE,
      entity_id: null,
      errors: [],
      warnings: prepared.warnings,
      normalized: {
        external_id: row.external_id,
        customer_id: prepared.customerId,
        vehicle_id: prepared.vehicleId ?? null,
        site_id: prepared.siteId,
        location_id: prepared.locationId ?? null,
        bin_label: prepared.resolvedBinLabel ?? null,
        label: row.label,
        season: row.season,
        tyre_count: row.tyre_count,
        rim_type: row.rim_type,
        brand: row.brand,
        model: row.model,
        dimension: row.dimension,
        dot_codes: row.dot_codes,
        tread_depth_mm_json: row.tread_depth_mm_json,
        positions_json: row.positions_json,
        condition_notes: row.condition_notes,
        status: row.status,
        stored_since: row.stored_since,
        last_change_on: row.last_change_on,
        planned_swap_on: row.planned_swap_on,
      },
    };
  });
}
