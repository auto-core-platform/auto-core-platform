import { ImportRowAction } from '@prisma/client';
import { skuKey } from '../inventory/catalog-item-sku.js';
import { addIsoDays } from '../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import {
  cell,
  errorRow,
  invalidIssue,
  parseIsoDay,
  requiredIssue,
} from './canonical-csv-cell.util.js';
import { toIsoDayText } from './import-german-values.js';
import { IMPORT_ERROR_CODES } from './import.constants.js';
import type { DryRunRowResult, ImportRowIssue } from './import.types.js';
import { parseGermanNumber } from './number-parse.util.js';
import {
  duplicateIssue,
  findPart,
  findSiteId,
  isRemoveMark,
  PART_SITE_DUPLICATE,
  partSiteKey,
  type PartSiteSettingPlanContext,
} from './part-site-setting-import.logic.js';

const MAX_MONTH_QUANTITY = 1_000_000;
const MAX_MONTHS = 36;
/** Old systems write days like 01.01.0000, and PostgreSQL has no year 0. */
const FIRST_DAY = '1900-01-01';

const PART_MONTH_DUPLICATE = {
  code: IMPORT_ERROR_CODES.PART_MONTH_DUPLICATE,
  message: 'Part, site and month repeat row',
};

const DATE_FIELDS = [
  'last_issue_date',
  'last_receipt_date',
  'first_receipt_date',
] as const;

/** Days as `YYYY-MM-DD`. */
export type PartSiteDates = Record<(typeof DATE_FIELDS)[number], string | null>;

const NO_DATES: PartSiteDates = {
  last_issue_date: null,
  last_receipt_date: null,
  first_receipt_date: null,
};

export type PartHistoryPlanContext = Pick<
  PartSiteSettingPlanContext,
  'partBySku' | 'siteIdByCode' | 'seenInFile'
> & {
  /** `loadSiteCutoverDays` of the sites in the slice. */
  cutoverDayBySite: Map<string, string>;
};

export type PartSiteHistoryPlanContext = PartHistoryPlanContext & {
  /** By `partSiteKey`. */
  datesByKey: Map<string, PartSiteDates>;
};

export type PartMonthlyQuantityPlanContext = PartHistoryPlanContext & {
  /** By `partMonthKey`. */
  quantityByKey: Map<string, number>;
};

type PartSitePayload = {
  external_id: string;
  part_id: string;
  site_id: string;
  part_number: string;
  site_code: string;
};

/** The dates are the values after the import, not the cells. */
export type PartSiteHistoryPayload = PartSitePayload &
  PartSiteDates & {
    existing_last_issue_date: string | null;
    existing_last_receipt_date: string | null;
    existing_first_receipt_date: string | null;
  };

/** `month` is `YYYY-MM`; a null quantity removes the month. */
export type PartMonthlyQuantityPayload = PartSitePayload & {
  month: string;
  quantity: number | null;
  existing_quantity: number | null;
};

export function partMonthKey(
  partId: string,
  siteId: string,
  month: string,
): string {
  return `${partSiteKey(partId, siteId)}|${month}`;
}

export function samePartSiteDates(a: PartSiteDates, b: PartSiteDates): boolean {
  return DATE_FIELDS.every((field) => a[field] === b[field]);
}

export function hasPartSiteDates(dates: PartSiteDates): boolean {
  return !samePartSiteDates(dates, NO_DATES);
}

/** A real day from 1900 on as `YYYY-MM-DD`, or null. */
function parseHistoryDay(raw: string): string | null {
  const day = parseIsoDay(toIsoDayText(raw));
  return day && day >= FIRST_DAY ? day : null;
}

/** `YYYY-MM` from `YYYY-MM`, `MM/YYYY`, `MM.YYYY` or a full day, as Excel may write it. */
export function parseImportMonth(raw: string): string | null {
  const german = /^(\d{1,2})[/.](\d{4})$/.exec(raw);
  const text = german ? `${german[2]}-${german[1].padStart(2, '0')}` : raw;
  const day = /^\d{4}-\d{2}$/.test(text) ? `${text}-01` : text;
  return parseHistoryDay(day)?.slice(0, 7) ?? null;
}

function shiftMonth(month: string, by: number): string {
  const date = new Date(`${month}-01T00:00:00.000Z`);
  date.setUTCMonth(date.getUTCMonth() + by);
  return date.toISOString().slice(0, 7);
}

/** `2026-11-05` as `05.11.2026` and `2026-11` as `11/2026`. */
function displayDate(value: string): string {
  const parts = value.split('-').reverse();
  return parts.join(parts.length === 3 ? '.' : '/');
}

function noCutoverIssue(): ImportRowIssue {
  return {
    code: IMPORT_ERROR_CODES.PART_HISTORY_NO_CUTOVER,
    message: 'The site has no opening stock yet',
    field: 'site_code',
  };
}

function afterCutoverIssue(field: string, lastAllowed: string): ImportRowIssue {
  const last = displayDate(lastAllowed);
  return {
    code: IMPORT_ERROR_CODES.PART_HISTORY_AFTER_CUTOVER,
    message: `${field} must not be after ${last}`,
    field,
    params: { last },
  };
}

/** Part and site of a row, with the start of its external id. */
function readPartSite(
  record: Record<string, string>,
  mapping: Record<string, string>,
  ctx: PartHistoryPlanContext,
  issues: ImportRowIssue[],
) {
  const partNumber = cell(record, mapping, 'part_number');
  const siteCode = cell(record, mapping, 'site_code');
  return {
    partNumber,
    siteCode,
    externalId:
      partNumber && siteCode ? `${skuKey(partNumber)}|${siteCode}` : null,
    partId: findPart(partNumber, ctx, issues)?.id,
    siteId: findSiteId(siteCode, ctx, issues),
  };
}

function plannedRow(
  rowNo: number,
  action: ImportRowAction,
  normalized: PartSitePayload,
): DryRunRowResult {
  return {
    row_no: rowNo,
    external_id: normalized.external_id,
    action,
    entity_id: normalized.part_id,
    errors: [],
    warnings: [],
    normalized,
  };
}

/** An empty cell is null, an unreadable one adds an issue. */
function parseDateCell(
  raw: string,
  field: string,
  issues: ImportRowIssue[],
): string | null {
  if (raw === '') return null;
  const day = parseHistoryDay(raw);
  if (!day) {
    issues.push(invalidIssue(field, `${field} must be a date from 1900 on`));
  }
  return day;
}

/** The dates the file sets: an empty cell clears one, a column that is not there is left out. */
function parseDates(
  record: Record<string, string>,
  mapping: Record<string, string>,
  issues: ImportRowIssue[],
): Partial<PartSiteDates> {
  const fields = DATE_FIELDS.filter(
    (field) => mapping[field] && record[mapping[field]] !== undefined,
  );
  if (fields.length === 0) issues.push(requiredIssue(DATE_FIELDS[0]));
  return Object.fromEntries(
    fields.map((field) => [
      field,
      parseDateCell(cell(record, mapping, field), field, issues),
    ]),
  );
}

/** ACP counts from the cutover day on. A date that is only cleared is not checked. */
function dateLimitIssues(
  dates: Partial<PartSiteDates>,
  cutoverDay: string | undefined,
): ImportRowIssue[] {
  const filled = DATE_FIELDS.filter((field) => dates[field]);
  if (filled.length === 0) return [];
  if (!cutoverDay) return [noCutoverIssue()];
  return filled
    .filter((field) => (dates[field] ?? '') > cutoverDay)
    .map((field) => afterCutoverIssue(field, cutoverDay));
}

function receiptOrderIssues(target: PartSiteDates): ImportRowIssue[] {
  const { first_receipt_date: first, last_receipt_date: last } = target;
  return first && last && first > last
    ? [
        invalidIssue(
          'first_receipt_date',
          'first_receipt_date must not be after last_receipt_date',
        ),
      ]
    : [];
}

function datesAction(
  stored: PartSiteDates,
  target: PartSiteDates,
): ImportRowAction {
  if (samePartSiteDates(stored, target)) return ImportRowAction.SKIP;
  return hasPartSiteDates(stored)
    ? ImportRowAction.UPDATE
    : ImportRowAction.CREATE;
}

/** Plans one row of the dates file. */
export function planPartSiteHistoryRow(
  rowNo: number,
  record: Record<string, string>,
  mapping: Record<string, string>,
  ctx: PartSiteHistoryPlanContext,
): DryRunRowResult {
  const issues: ImportRowIssue[] = [];
  const { partNumber, siteCode, externalId, partId, siteId } = readPartSite(
    record,
    mapping,
    ctx,
    issues,
  );
  const dates = parseDates(record, mapping, issues);
  if (!externalId || !partId || !siteId) {
    return errorRow(rowNo, externalId, issues);
  }
  const key = partSiteKey(partId, siteId);
  const duplicate = duplicateIssue(
    key,
    rowNo,
    ctx.seenInFile,
    PART_SITE_DUPLICATE,
  );
  if (duplicate) issues.push(duplicate);
  const stored = ctx.datesByKey.get(key) ?? NO_DATES;
  const target: PartSiteDates = { ...stored, ...dates };
  issues.push(
    ...dateLimitIssues(dates, ctx.cutoverDayBySite.get(siteId)),
    ...receiptOrderIssues(target),
  );
  if (issues.length > 0) return errorRow(rowNo, externalId, issues);

  const normalized: PartSiteHistoryPayload = {
    external_id: externalId,
    part_id: partId,
    site_id: siteId,
    part_number: partNumber,
    site_code: siteCode,
    ...target,
    existing_last_issue_date: stored.last_issue_date,
    existing_last_receipt_date: stored.last_receipt_date,
    existing_first_receipt_date: stored.first_receipt_date,
  };
  return plannedRow(rowNo, datesAction(stored, target), normalized);
}

function parseMonthCell(raw: string, issues: ImportRowIssue[]): string | null {
  if (raw === '') {
    issues.push(requiredIssue('month'));
    return null;
  }
  const month = parseImportMonth(raw);
  if (!month) {
    issues.push(
      invalidIssue('month', 'month must be a month like 11/2026, from 1900 on'),
    );
  }
  return month;
}

/** The mark removes the month (null); a problem is undefined. */
function parseMonthQuantity(
  raw: string,
  issues: ImportRowIssue[],
): number | null | undefined {
  if (raw === '') {
    issues.push(requiredIssue('quantity'));
    return undefined;
  }
  if (isRemoveMark(raw)) return null;
  const value = parseGermanNumber(raw);
  if (
    value === null ||
    Math.abs(value) > MAX_MONTH_QUANTITY ||
    Number(value.toFixed(3)) !== value
  ) {
    issues.push(
      invalidIssue(
        'quantity',
        `quantity must be a number from -${MAX_MONTH_QUANTITY} to ${MAX_MONTH_QUANTITY} with at most 3 decimals`,
      ),
    );
    return undefined;
  }
  // "-0" is zero.
  return value === 0 ? 0 : value;
}

/** ACP books the month of the cutover itself when it starts on the first day. */
function monthLimitIssue(
  month: string,
  cutoverDay: string | undefined,
): ImportRowIssue | null {
  if (!cutoverDay) return noCutoverIssue();
  const last = addIsoDays(cutoverDay, -1).slice(0, 7);
  if (month > last) return afterCutoverIssue('month', last);
  const oldest = shiftMonth(last, 1 - MAX_MONTHS);
  if (month >= oldest) return null;
  const first = displayDate(oldest);
  return {
    code: IMPORT_ERROR_CODES.PART_MONTH_TOO_OLD,
    message: `month must not be before ${first}`,
    field: 'month',
    params: { first },
  };
}

function quantityAction(
  stored: number | null,
  target: number | null,
): ImportRowAction {
  if (stored === target) return ImportRowAction.SKIP;
  return stored === null ? ImportRowAction.CREATE : ImportRowAction.UPDATE;
}

/** Plans one row of the months file. */
export function planPartMonthlyQuantityRow(
  rowNo: number,
  record: Record<string, string>,
  mapping: Record<string, string>,
  ctx: PartMonthlyQuantityPlanContext,
): DryRunRowResult {
  const issues: ImportRowIssue[] = [];
  const partSite = readPartSite(record, mapping, ctx, issues);
  const { partId, siteId } = partSite;
  const month = parseMonthCell(cell(record, mapping, 'month'), issues);
  const quantity = parseMonthQuantity(
    cell(record, mapping, 'quantity'),
    issues,
  );
  const externalId =
    partSite.externalId && month ? `${partSite.externalId}|${month}` : null;
  if (!externalId || !partId || !siteId || !month) {
    return errorRow(rowNo, externalId, issues);
  }
  const key = partMonthKey(partId, siteId, month);
  const duplicate = duplicateIssue(
    key,
    rowNo,
    ctx.seenInFile,
    PART_MONTH_DUPLICATE,
  );
  if (duplicate) issues.push(duplicate);
  // A month outside the limits can still be removed.
  const limit =
    quantity === null
      ? null
      : monthLimitIssue(month, ctx.cutoverDayBySite.get(siteId));
  if (limit) issues.push(limit);
  if (issues.length > 0 || quantity === undefined) {
    return errorRow(rowNo, externalId, issues);
  }

  const stored = ctx.quantityByKey.get(key) ?? null;
  const normalized: PartMonthlyQuantityPayload = {
    external_id: externalId,
    part_id: partId,
    site_id: siteId,
    part_number: partSite.partNumber,
    site_code: partSite.siteCode,
    month,
    quantity,
    existing_quantity: stored,
  };
  return plannedRow(rowNo, quantityAction(stored, quantity), normalized);
}
