import { ImportRowAction } from '@prisma/client';
import {
  cell,
  duplicateExternalIdIssue,
  invalidIssue,
  requiredIssue,
} from './canonical-csv-cell.util.js';
import { recordsEqual } from './customer-import.logic.js';
import { IMPORT_ERROR_CODES } from './import.constants.js';
import type {
  DryRunRowResult,
  ImportJobOptions,
  ImportRowIssue,
} from './import.types.js';
import { parseGermanNumber } from './number-parse.util.js';

export type NormalizedLaborPriceGroupRow = {
  external_id: string;
  code: string;
  name: string;
  hourly_rate: number;
  is_active: boolean | null;
};

export type LaborPriceGroupSnapshot = {
  code: string;
  name: string;
  hourly_rate: number;
  is_active: boolean;
};

export type LaborPriceGroupMatchContext = {
  mappingByExternalId: Map<string, string>;
  groupByCode: Map<string, string>;
  groupById: Map<string, LaborPriceGroupSnapshot>;
  externalIdSeenInFile: Map<string, number>;
  codeSeenInFile: Map<string, number>;
};

const MAX_HOURLY_RATE = 99_999_999.99;
const TRUE_VALUES = new Set(['true', '1', 'yes', 'ja', 'y', 'j']);
const FALSE_VALUES = new Set(['false', '0', 'no', 'nein', 'n']);

function parseHourlyRate(raw: string): number | null {
  const value = parseGermanNumber(raw);
  if (value === null || value < 0 || value > MAX_HOURLY_RATE) {
    return null;
  }
  return Math.abs(value * 100 - Math.round(value * 100)) < 1e-6 ? value : null;
}

function parseIsActive(raw: string): boolean | null | undefined {
  if (!raw) {
    return null;
  }
  const key = raw.toLowerCase();
  if (TRUE_VALUES.has(key)) {
    return true;
  }
  return FALSE_VALUES.has(key) ? false : undefined;
}

export function normalizeLaborPriceGroupRow(
  record: Record<string, string>,
  mapping: Record<string, string>,
): {
  row: NormalizedLaborPriceGroupRow | null;
  issues: ImportRowIssue[];
} {
  const issues: ImportRowIssue[] = [];
  const externalId = cell(record, mapping, 'external_id');
  const code = cell(record, mapping, 'code');
  const name = cell(record, mapping, 'name');
  if (!externalId) {
    issues.push(requiredIssue('external_id'));
  }
  if (!code) {
    issues.push(requiredIssue('code'));
  }
  if (!name) {
    issues.push(requiredIssue('name'));
  }

  const rate = parseHourlyRate(cell(record, mapping, 'hourly_rate'));
  if (rate === null) {
    issues.push({
      code: IMPORT_ERROR_CODES.INVALID_HOURLY_RATE,
      message: 'hourly_rate must be a non-negative amount with 2 decimals',
      field: 'hourly_rate',
    });
  }

  const isActive = parseIsActive(cell(record, mapping, 'is_active'));
  if (isActive === undefined) {
    issues.push(invalidIssue('is_active', 'is_active must be true or false'));
  }

  if (issues.length > 0 || rate === null || isActive === undefined) {
    return { row: null, issues };
  }
  return {
    row: {
      external_id: externalId,
      code,
      name,
      hourly_rate: rate,
      is_active: isActive,
    },
    issues,
  };
}

function buildPayload(row: NormalizedLaborPriceGroupRow) {
  return {
    external_id: row.external_id,
    code: row.code,
    name: row.name,
    hourly_rate: row.hourly_rate,
    ...(row.is_active === null ? {} : { is_active: row.is_active }),
  };
}

function duplicateRow(
  rowNo: number,
  row: NormalizedLaborPriceGroupRow,
  issue: ImportRowIssue,
): DryRunRowResult {
  return {
    row_no: rowNo,
    external_id: row.external_id,
    action: ImportRowAction.ERROR,
    entity_id: null,
    errors: [issue],
    warnings: [],
    normalized: null,
  };
}

function duplicateCodeIssue(
  context: LaborPriceGroupMatchContext,
  code: string,
  rowNo: number,
): ImportRowIssue | null {
  const key = code.toLowerCase();
  const first = context.codeSeenInFile.get(key);
  context.codeSeenInFile.set(key, first ?? rowNo);
  if (first === undefined) {
    return null;
  }
  return {
    code: IMPORT_ERROR_CODES.DUPLICATE_CODE_IN_FILE,
    message: `Duplicate code in file (first seen on row ${first})`,
    field: 'code',
  };
}

function planExisting(
  rowNo: number,
  row: NormalizedLaborPriceGroupRow,
  entityId: string,
  payload: Record<string, unknown>,
  context: LaborPriceGroupMatchContext,
  options: ImportJobOptions,
): DryRunRowResult {
  const existing = context.groupById.get(entityId);
  const comparable = Object.fromEntries(
    Object.entries(payload).filter(([key]) => key !== 'external_id'),
  );
  const unchanged =
    !existing ||
    recordsEqual(existing, comparable, options.fill_empty_only === true);
  const warnings: ImportRowIssue[] = [];
  if (!options.update_existing && !unchanged) {
    warnings.push({
      code: 'IMPORT_EXISTING_NOT_UPDATED',
      message: 'Existing group matched but update_existing is false',
    });
  }
  const skip = !options.update_existing || unchanged;
  return {
    row_no: rowNo,
    external_id: row.external_id,
    action: skip ? ImportRowAction.SKIP : ImportRowAction.UPDATE,
    entity_id: entityId,
    errors: [],
    warnings,
    normalized: payload,
  };
}

export function planLaborPriceGroupDryRunRow(
  rowNo: number,
  row: NormalizedLaborPriceGroupRow,
  context: LaborPriceGroupMatchContext,
  options: ImportJobOptions,
): DryRunRowResult {
  const duplicate =
    duplicateExternalIdIssue(
      context.externalIdSeenInFile,
      row.external_id,
      rowNo,
    ) ?? duplicateCodeIssue(context, row.code, rowNo);
  if (duplicate) {
    return duplicateRow(rowNo, row, duplicate);
  }

  const payload = buildPayload(row);
  const mappingId = context.mappingByExternalId.get(row.external_id) ?? null;
  const codeId = context.groupByCode.get(row.code.toLowerCase()) ?? null;
  if (mappingId && codeId && mappingId !== codeId) {
    return duplicateRow(rowNo, row, {
      code: IMPORT_ERROR_CODES.LABOR_CODE_CONFLICT,
      message:
        'external_id mapping and existing code refer to different groups',
      field: 'code',
    });
  }

  const entityId = mappingId ?? codeId;
  if (!entityId) {
    return {
      row_no: rowNo,
      external_id: row.external_id,
      action: ImportRowAction.CREATE,
      entity_id: null,
      errors: [],
      warnings: [],
      normalized: payload,
    };
  }
  return planExisting(rowNo, row, entityId, payload, context, options);
}
