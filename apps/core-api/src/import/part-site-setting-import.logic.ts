import { ImportRowAction } from '@prisma/client';
import { skuKey } from '../inventory/catalog-item-sku.js';
import {
  MAX_STOCK_LEVEL_QUANTITY,
  NO_STOCK_LEVEL,
  planStockLevel,
  sameStockLevel,
  type StockLevelInput,
  type StockLevelPart,
  type StockLevelValues,
} from '../inventory/catalog-item-stock-level.js';
import {
  cell,
  errorRow,
  invalidIssue,
  requiredIssue,
} from './canonical-csv-cell.util.js';
import { readImportFailureDetail } from './import-apply.errors.js';
import { IMPORT_ERROR_CODES } from './import.constants.js';
import type { DryRunRowResult, ImportRowIssue } from './import.types.js';
import { parseGermanNumber } from './number-parse.util.js';

/** Words that remove a value; an empty cell keeps it. */
const REMOVE_MARKS: ReadonlySet<string> = new Set(['löschen', 'delete']);

type PartSiteSettingPart = StockLevelPart & { id: string };

export type PartSiteSettingPlanContext = {
  /** By `skuKey`. */
  partBySku: Map<string, PartSiteSettingPart>;
  /** Active sites only. */
  siteIdByCode: Map<string, string>;
  /** By `partSiteKey`. */
  levelByKey: Map<string, StockLevelValues>;
  seenInFile: Map<string, number>;
};

/** `min_stock` and `refill_to` are the values after the import, not the cells. */
export type PartSiteSettingPayload = {
  external_id: string;
  part_id: string;
  site_id: string;
  part_number: string;
  site_code: string;
  min_stock: number | null;
  refill_to: number | null;
  existing_min_stock: number | null;
  existing_refill_to: number | null;
};

export function partSiteKey(partId: string, siteId: string): string {
  return `${partId}|${siteId}`;
}

/** The cell says that the stored value goes away. */
export function isRemoveMark(raw: string): boolean {
  // Files from macOS can hold "ö" as two characters.
  return REMOVE_MARKS.has(raw.normalize('NFC').toLowerCase());
}

function isStorableQuantity(value: number): boolean {
  return (
    value >= 0 &&
    value <= MAX_STOCK_LEVEL_QUANTITY &&
    Number(value.toFixed(3)) === value
  );
}

/** Empty keeps the stored value (undefined), the mark removes it (null). */
function parseQuantityCell(
  raw: string,
  field: string,
  issues: ImportRowIssue[],
): number | null | undefined {
  if (raw === '') return undefined;
  if (isRemoveMark(raw)) return null;
  const value = parseGermanNumber(raw);
  if (value === null || !isStorableQuantity(value)) {
    issues.push(
      invalidIssue(
        field,
        `${field} must be a number from 0 to ${MAX_STOCK_LEVEL_QUANTITY} with at most 3 decimals`,
      ),
    );
    return undefined;
  }
  return value;
}

export function findPart(
  partNumber: string,
  ctx: Pick<PartSiteSettingPlanContext, 'partBySku'>,
  issues: ImportRowIssue[],
): PartSiteSettingPart | undefined {
  if (!partNumber) {
    issues.push(requiredIssue('part_number'));
    return undefined;
  }
  const part = ctx.partBySku.get(skuKey(partNumber));
  if (!part) {
    issues.push({
      code: 'CATALOG_ITEM_NOT_FOUND',
      message: `Unknown part "${partNumber}"`,
      field: 'part_number',
    });
  }
  return part;
}

export function findSiteId(
  siteCode: string,
  ctx: Pick<PartSiteSettingPlanContext, 'siteIdByCode'>,
  issues: ImportRowIssue[],
): string | undefined {
  if (!siteCode) {
    issues.push(requiredIssue('site_code'));
    return undefined;
  }
  const siteId = ctx.siteIdByCode.get(siteCode);
  if (!siteId) {
    issues.push({
      code: IMPORT_ERROR_CODES.PART_SITE_UNKNOWN_SITE,
      message: `Unknown or inactive site "${siteCode}"`,
      field: 'site_code',
    });
  }
  return siteId;
}

/** What a repeated part and site is reported as; the row number follows the message. */
export const PART_SITE_DUPLICATE = {
  code: IMPORT_ERROR_CODES.PART_SITE_DUPLICATE,
  message: 'Part and site repeat row',
};

/** Remembers the first row of a key; a later row with the same key gets the issue. */
export function duplicateIssue(
  key: string,
  rowNo: number,
  seenInFile: Map<string, number>,
  { code, message }: Pick<ImportRowIssue, 'code' | 'message'>,
): ImportRowIssue | null {
  const first = seenInFile.get(key);
  if (first === undefined) {
    seenInFile.set(key, rowNo);
    return null;
  }
  return { code, message: `${message} ${first}`, field: 'part_number' };
}

/** The target values, or the rule of the part page that refuses them. */
function planTarget(
  part: PartSiteSettingPart,
  input: StockLevelInput,
  stored: StockLevelValues,
): { target: StockLevelValues } | { issue: ImportRowIssue } {
  try {
    return { target: planStockLevel(part, input, stored) };
  } catch (error) {
    const issue = readImportFailureDetail(error);
    if (!issue) throw error;
    return { issue };
  }
}

function rowAction(
  stored: StockLevelValues,
  target: StockLevelValues,
): ImportRowAction {
  if (sameStockLevel(stored, target)) return ImportRowAction.SKIP;
  return stored.min_stock === null
    ? ImportRowAction.CREATE
    : ImportRowAction.UPDATE;
}

/** Plans one row: part and site, the cells, then the same rules as on the part page. */
export function planPartSiteSettingRow(
  rowNo: number,
  record: Record<string, string>,
  mapping: Record<string, string>,
  ctx: PartSiteSettingPlanContext,
): DryRunRowResult {
  const partNumber = cell(record, mapping, 'part_number');
  const siteCode = cell(record, mapping, 'site_code');
  // One key per part and site, so the reconcile of large files finds repeated rows.
  const externalId =
    partNumber && siteCode ? `${skuKey(partNumber)}|${siteCode}` : null;
  const issues: ImportRowIssue[] = [];
  const part = findPart(partNumber, ctx, issues);
  const siteId = findSiteId(siteCode, ctx, issues);
  const input: StockLevelInput = {
    min_stock: parseQuantityCell(
      cell(record, mapping, 'min_stock'),
      'min_stock',
      issues,
    ),
    refill_to: parseQuantityCell(
      cell(record, mapping, 'refill_to'),
      'refill_to',
      issues,
    ),
  };
  if (!externalId || !part || !siteId) {
    return errorRow(rowNo, externalId, issues);
  }
  const key = partSiteKey(part.id, siteId);
  const duplicate = duplicateIssue(
    key,
    rowNo,
    ctx.seenInFile,
    PART_SITE_DUPLICATE,
  );
  if (duplicate) issues.push(duplicate);
  if (issues.length > 0) return errorRow(rowNo, externalId, issues);

  const stored = ctx.levelByKey.get(key) ?? NO_STOCK_LEVEL;
  const planned = planTarget(part, input, stored);
  if ('issue' in planned) return errorRow(rowNo, externalId, [planned.issue]);
  const { target } = planned;
  const normalized: PartSiteSettingPayload = {
    external_id: externalId,
    part_id: part.id,
    site_id: siteId,
    part_number: partNumber,
    site_code: siteCode,
    min_stock: target.min_stock,
    refill_to: target.refill_to,
    existing_min_stock: stored.min_stock,
    existing_refill_to: stored.refill_to,
  };
  return {
    row_no: rowNo,
    external_id: externalId,
    action: rowAction(stored, target),
    entity_id: part.id,
    errors: [],
    warnings: [],
    normalized,
  };
}
