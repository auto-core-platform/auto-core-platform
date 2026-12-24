import { ImportRowAction } from '@prisma/client';
import {
  cell,
  duplicateExternalIdIssue,
  errorRow,
  invalidIssue,
  requiredIssue,
} from './canonical-csv-cell.util.js';
import { IMPORT_ERROR_CODES } from './import.constants.js';
import type {
  DryRunRowResult,
  ImportJobOptions,
  ImportRowIssue,
} from './import.types.js';
import {
  canonicalLaborMakeKey,
  resolveLaborMakePrefix,
} from './labor-operation-make.js';
import {
  hoursToAw,
  unlikelyHoursWarnings,
  type AwMinutesForBrand,
} from './labor-import-hours.js';
import {
  LABOR_FITMENT_OVERLAP_ISSUE,
  standardTimesOverlap,
  type StandardTimeQualifier,
} from './labor-standard-time-overlap.js';
import { parseGermanNumber } from './number-parse.util.js';

export type NormalizedStandardTimeRow = {
  external_id: string;
  make: string;
  code: string;
  model: string;
  year_from: number | null;
  year_to: number | null;
  engine_code: string | null;
  standard_hours: number;
};

export type StandardTimeFitmentSnapshot = {
  id: string;
  standard_aw: number | null;
};

export type StandardTimeMatchContext = {
  mappingByExternalId: Map<string, string>;
  /** Operation ids by lower-case, make-prefixed code. */
  operationByCode: Map<string, { id: string; make_brand_id: number | null }>;
  /** Make brand ids by canonical make key. */
  brandIdByMake: Map<string, number>;
  /** Fitments of the tenant by their match key. */
  fitmentByKey: Map<string, StandardTimeFitmentSnapshot>;
  /** Times per operation id: the stored ones, then those this file adds. */
  qualifiersByOperation: Map<string, StandardTimeQualifier[]>;
  fitmentIds: Set<string>;
  canonicalMakeByKey: Map<string, string>;
  makePrefixes: Record<string, string> | undefined;
  externalIdSeenInFile: Map<string, number>;
  keySeenInFile: Map<string, number>;
  awMinutesFor: AwMinutesForBrand;
};

const MIN_YEAR = 1900;
const MAX_YEAR = 2100;
const MAX_STANDARD_AW = 99_999_999.99;

function parseStandardHours(raw: string): number | null {
  const value = parseGermanNumber(raw);
  if (value === null || value <= 0 || value > MAX_STANDARD_AW) {
    return null;
  }
  return Math.abs(value * 100 - Math.round(value * 100)) < 1e-6 ? value : null;
}

function parseOptionalYear(
  raw: string,
  field: string,
  issues: ImportRowIssue[],
): number | null {
  if (raw === '') {
    return null;
  }
  const year = /^\d{4}$/.test(raw) ? Number(raw) : Number.NaN;
  if (!(year >= MIN_YEAR && year <= MAX_YEAR)) {
    issues.push(invalidIssue(field, `${field} must be a year 1900-2100`));
    return null;
  }
  return year;
}

function collectRequired(
  record: Record<string, string>,
  mapping: Record<string, string>,
  issues: ImportRowIssue[],
) {
  const values = {
    external_id: cell(record, mapping, 'external_id'),
    make: cell(record, mapping, 'make'),
    code: cell(record, mapping, 'code'),
    model: cell(record, mapping, 'model'),
  };
  for (const [field, value] of Object.entries(values)) {
    if (!value) {
      issues.push(requiredIssue(field));
    }
  }
  return values;
}

export function normalizeStandardTimeRow(
  record: Record<string, string>,
  mapping: Record<string, string>,
): { row: NormalizedStandardTimeRow | null; issues: ImportRowIssue[] } {
  const issues: ImportRowIssue[] = [];
  const required = collectRequired(record, mapping, issues);
  const yearFrom = parseOptionalYear(
    cell(record, mapping, 'year_from'),
    'year_from',
    issues,
  );
  const yearTo = parseOptionalYear(
    cell(record, mapping, 'year_to'),
    'year_to',
    issues,
  );
  if (yearFrom !== null && yearTo !== null && yearFrom > yearTo) {
    issues.push(invalidIssue('year_to', 'year_from must not be after year_to'));
  }
  const standardHours = parseStandardHours(
    cell(record, mapping, 'standard_aw'),
  );
  if (standardHours === null) {
    issues.push({
      code: 'LABOR_FITMENT_STANDARD_AW_INVALID',
      message: 'standard_aw must be positive hours with 2 decimals',
      field: 'standard_aw',
    });
  }
  if (issues.length > 0 || standardHours === null) {
    return { row: null, issues };
  }
  return {
    row: {
      ...required,
      year_from: yearFrom,
      year_to: yearTo,
      engine_code: cell(record, mapping, 'engine_code') || null,
      standard_hours: standardHours,
    },
    issues,
  };
}

/** The make-prefixed code the operation import gives an operation of this make. */
export function prefixedOperationCode(
  make: string,
  code: string,
  context: Pick<
    StandardTimeMatchContext,
    'canonicalMakeByKey' | 'makePrefixes'
  >,
): string {
  const prefix = resolveLaborMakePrefix(
    canonicalLaborMakeKey(make, context.canonicalMakeByKey),
    context.makePrefixes,
  );
  return `${prefix}${code}`;
}

/** Match key of a fitment within one operation; make, model and engine compare case-insensitively. */
export function standardTimeKey(
  operationId: string,
  fitment: {
    make: string;
    model: string;
    year_from: number | null;
    year_to: number | null;
    engine_code: string | null;
  },
  canonicalMakeByKey: Map<string, string>,
): string {
  return JSON.stringify([
    operationId,
    canonicalLaborMakeKey(fitment.make, canonicalMakeByKey).canonical,
    fitment.model.trim().toLowerCase(),
    fitment.year_from,
    fitment.year_to,
    fitment.engine_code?.trim().toLowerCase() ?? null,
  ]);
}

function operationMatchesMake(
  operation: { make_brand_id: number | null },
  make: string,
  context: StandardTimeMatchContext,
): boolean {
  if (operation.make_brand_id === null) {
    return true;
  }
  const { canonical } = canonicalLaborMakeKey(make, context.canonicalMakeByKey);
  return context.brandIdByMake.get(canonical) === operation.make_brand_id;
}

function rowIssue(
  rowNo: number,
  row: NormalizedStandardTimeRow,
  issue: ImportRowIssue,
): DryRunRowResult {
  return errorRow(rowNo, row.external_id, [issue]);
}

type StandardTimePayload = NormalizedStandardTimeRow & {
  standard_aw: number;
  labor_operation_id: string;
};

function planMatched(
  rowNo: number,
  row: NormalizedStandardTimeRow,
  existing: StandardTimeFitmentSnapshot,
  payload: StandardTimePayload,
  options: ImportJobOptions,
): DryRunRowResult {
  const unchanged =
    existing.standard_aw === payload.standard_aw ||
    (options.fill_empty_only === true && existing.standard_aw !== null);
  const warnings = unlikelyHoursWarnings(row.standard_hours);
  if (!options.update_existing && !unchanged) {
    warnings.push({
      code: 'IMPORT_EXISTING_NOT_UPDATED',
      message: 'Existing fitment matched but update_existing is false',
    });
  }
  const skip = !options.update_existing || unchanged;
  return {
    row_no: rowNo,
    external_id: row.external_id,
    action: skip ? ImportRowAction.SKIP : ImportRowAction.UPDATE,
    entity_id: existing.id,
    errors: [],
    warnings,
    normalized: payload,
  };
}

/** True when the row gives a time to a new fitment or to one without a time. */
function addsTime(
  existing: StandardTimeFitmentSnapshot | undefined,
  options: ImportJobOptions,
): boolean {
  if (!existing) return true;
  return existing.standard_aw === null && options.update_existing === true;
}

/** Records the row's time for later rows; false when it overlaps another one. */
function claimTime(
  qualifiersByOperation: StandardTimeMatchContext['qualifiersByOperation'],
  operationId: string,
  row: NormalizedStandardTimeRow,
): boolean {
  const qualifiers = qualifiersByOperation.get(operationId) ?? [];
  if (qualifiers.some((other) => standardTimesOverlap(row, other))) {
    return false;
  }
  qualifiersByOperation.set(operationId, [...qualifiers, row]);
  return true;
}

export function planStandardTimeDryRunRow(
  rowNo: number,
  row: NormalizedStandardTimeRow,
  context: StandardTimeMatchContext,
  options: ImportJobOptions,
): DryRunRowResult {
  const duplicateId = duplicateExternalIdIssue(
    context.externalIdSeenInFile,
    row.external_id,
    rowNo,
  );
  if (duplicateId) {
    return rowIssue(rowNo, row, duplicateId);
  }
  const operation = context.operationByCode.get(
    prefixedOperationCode(row.make, row.code, context).toLowerCase(),
  );
  if (!operation) {
    return rowIssue(rowNo, row, {
      code: 'LABOR_OPERATION_UNKNOWN',
      message: 'No operation found for this make and code',
      field: 'code',
    });
  }
  if (!operationMatchesMake(operation, row.make, context)) {
    return rowIssue(rowNo, row, {
      code: IMPORT_ERROR_CODES.LABOR_CODE_OTHER_MAKE,
      message: 'code belongs to a labor operation of another make',
      field: 'make',
    });
  }
  const operationId = operation.id;
  const key = standardTimeKey(operationId, row, context.canonicalMakeByKey);
  const first = context.keySeenInFile.get(key);
  context.keySeenInFile.set(key, first ?? rowNo);
  if (first !== undefined) {
    return rowIssue(rowNo, row, {
      code: IMPORT_ERROR_CODES.NATURAL_KEY_CONFLICT,
      message: `Same fitment key as row ${first}`,
      field: 'model',
    });
  }

  const make = canonicalLaborMakeKey(row.make, context.canonicalMakeByKey);
  const awMinutes = context.awMinutesFor(
    context.brandIdByMake.get(make.canonical) ?? null,
  );
  const payload = {
    ...row,
    standard_aw: hoursToAw(row.standard_hours, awMinutes),
    labor_operation_id: operationId,
  };
  if (payload.standard_aw > MAX_STANDARD_AW) {
    return rowIssue(rowNo, row, {
      code: 'LABOR_FITMENT_STANDARD_AW_INVALID',
      message: 'standard_aw is too large',
      field: 'standard_aw',
    });
  }
  const existing = context.fitmentByKey.get(key);
  const mappedId = context.mappingByExternalId.get(row.external_id);
  if (
    mappedId &&
    context.fitmentIds.has(mappedId) &&
    mappedId !== existing?.id
  ) {
    return rowIssue(rowNo, row, {
      code: 'LABOR_FITMENT_KEY_CONFLICT',
      message: 'external_id is mapped to a fitment with another key',
      field: 'external_id',
    });
  }
  if (
    addsTime(existing, options) &&
    !claimTime(context.qualifiersByOperation, operationId, row)
  ) {
    return rowIssue(rowNo, row, LABOR_FITMENT_OVERLAP_ISSUE);
  }
  if (!existing) {
    return {
      row_no: rowNo,
      external_id: row.external_id,
      action: ImportRowAction.CREATE,
      entity_id: null,
      errors: [],
      warnings: unlikelyHoursWarnings(row.standard_hours),
      normalized: payload,
    };
  }
  return planMatched(rowNo, row, existing, payload, options);
}
