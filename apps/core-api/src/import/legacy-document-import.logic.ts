import { createHash } from 'node:crypto';
import { ImportEntityType } from '@prisma/client';
import {
  amountOutOfRangeIssue,
  cell,
  invalidIssue,
  optionalDay,
  parseIsoDay,
  requiredIssue,
} from './canonical-csv-cell.util.js';
import type { ImportRowIssue } from './import.types.js';
import {
  exceedsMoneyColumn,
  tryParseMoneyToCents,
} from './migration-money.util.js';

/** Document types each legacy import type accepts (the canonical file mixes all of them). */
export const LEGACY_DOC_TYPES_BY_ENTITY = {
  [ImportEntityType.LEGACY_INVOICE]: ['INVOICE', 'CREDIT_MEMO'],
  [ImportEntityType.LEGACY_SERVICE_ORDER]: [
    'SERVICE_ORDER',
    'QUOTE',
    'WARRANTY_CLAIM',
    'SERVICE_CONTRACT',
    'TYRE_ORDER',
    'VEHICLE_HISTORY_SUMMARY',
  ],
} as const;

export type LegacyImportEntityType = keyof typeof LEGACY_DOC_TYPES_BY_ENTITY;

export const LEGACY_ORIGINS = ['SOURCE', 'PRIOR_SYSTEM'] as const;
export const LEGACY_LINE_TYPES = [
  'LABOR',
  'PART',
  'EXTERNAL_SERVICE',
  'FEE',
  'TEXT',
] as const;
const COST_BEARERS = ['CUSTOMER', 'WARRANTY', 'GOODWILL', 'INTERNAL'] as const;
const MAX_INT = 2_147_483_647;
const SIGNED_MONEY = /^-?(0|[1-9]\d{0,17})\.\d{2}$/;
/** Matches Decimal(10,3): at most 7 integer digits. */
const SIGNED_QTY = /^-?(0|[1-9]\d{0,6})\.\d{3}$/;
const PCT = /^(0|[1-9]\d?|100)\.\d{2}$/;

export type VatBucket = {
  tax_code: string;
  vat_rate: string;
  vat_note: string | null;
  net: string;
  vat: string;
  gross: string;
};

export type NormalizedLegacyDocument = {
  record_kind: 'DOCUMENT';
  external_id: string;
  doc_type: string;
  origin: string;
  doc_no: string;
  doc_date: string;
  due_date: string | null;
  order_no: string | null;
  legal_entity_code: string;
  site_code: string | null;
  customer_external_id: string | null;
  bill_to_customer_external_id: string | null;
  vehicle_external_id: string | null;
  vin_snapshot: string | null;
  mileage: number | null;
  currency: string;
  net_total: string;
  vat_total: string;
  gross_total: string;
  vat_breakdown: VatBucket[];
  detail_level: 'LINES' | 'SUMMARY';
  summary_text: string | null;
  pdf_asset_name: string | null;
  legal_hold: boolean;
  /** Number of the invoice a credit memo corrects, as the source states it. */
  corrected_doc_no: string | null;
  payload_sha256: string;
  source_row: Record<string, string>;
};

export type NormalizedLegacyLine = {
  record_kind: 'LINE';
  external_id: string;
  document_external_id: string;
  line_no: number;
  line_type: string;
  job_no: string | null;
  job_text: string | null;
  code: string;
  description: string;
  quantity: string;
  unit: string;
  unit_price: string;
  discount_pct: string;
  net: string;
  vat_rate: string;
  vat: string;
  gross: string;
  tax_code: string | null;
  vat_note: string | null;
  cost_bearer: string | null;
  cost_bearer_label: string | null;
  payload_sha256: string;
  source_row: Record<string, string>;
};

export type Normalized<T> = { row: T | null; issues: ImportRowIssue[] };

/**
 * SHA-256 over the source cells as `[column, value]` pairs sorted by column name. The sort makes the hash
 * independent of the file's column order, so it can be recomputed from the JSONB copy kept with the record
 * (JSONB does not keep key order).
 */
export function hashSourceRow(source: Record<string, string>): string {
  const pairs = Object.entries(source).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  return createHash('sha256').update(JSON.stringify(pairs)).digest('hex');
}

function cellReader(
  record: Record<string, string>,
  mapping: Record<string, string>,
  issues: ImportRowIssue[],
) {
  const text = (field: string) => cell(record, mapping, field);
  const required = (field: string) => {
    const value = text(field);
    if (!value) {
      issues.push(requiredIssue(field));
    }
    return value;
  };
  return { text, required };
}

/** Every source cell of the row, independent of the column mapping. */
function sourceRow(record: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(record));
}

function optional(
  record: Record<string, string>,
  mapping: Record<string, string>,
  field: string,
): string | null {
  return cell(record, mapping, field) || null;
}

function moneyCents(raw: string): bigint | null {
  return SIGNED_MONEY.test(raw) && !exceedsMoneyColumn(raw)
    ? tryParseMoneyToCents(raw)
    : null;
}

function parseBool(raw: string): boolean | null {
  if (raw === 'true') {
    return true;
  }
  return raw === 'false' ? false : null;
}

function parseMileage(raw: string, issues: ImportRowIssue[]): number | null {
  const km = /^\d{1,10}$/.test(raw) ? Number(raw) : null;
  if (km !== null && km <= MAX_INT) {
    return km;
  }
  if (raw !== '') {
    issues.push(invalidIssue('mileage', 'mileage must be 0-2147483647'));
  }
  return null;
}

function parseEnum(
  raw: string,
  allowed: readonly string[],
  field: string,
  issues: ImportRowIssue[],
): string {
  if (raw === '') {
    issues.push(requiredIssue(field));
  } else if (!allowed.includes(raw)) {
    issues.push(
      invalidIssue(field, `${field} must be one of ${allowed.join(', ')}`),
    );
  }
  return raw;
}

function parseMoneyField(
  raw: string,
  field: string,
  issues: ImportRowIssue[],
): string {
  if (exceedsMoneyColumn(raw)) {
    issues.push(amountOutOfRangeIssue(field));
  } else if (moneyCents(raw) === null) {
    issues.push(invalidIssue(field, `${field} must be an exact money amount`));
  }
  return raw;
}

const BUCKET_KEYS = 'gross,net,tax_code,vat,vat_note,vat_rate';

function hasBucketText(bucket: Record<string, unknown>): boolean {
  return (
    typeof bucket.tax_code === 'string' &&
    bucket.tax_code !== '' &&
    (bucket.vat_note === null || typeof bucket.vat_note === 'string') &&
    typeof bucket.vat_rate === 'string' &&
    PCT.test(bucket.vat_rate)
  );
}

function hasBucketMoney(bucket: Record<string, unknown>): boolean {
  return ['net', 'vat', 'gross'].every(
    (key) =>
      typeof bucket[key] === 'string' && moneyCents(bucket[key]) !== null,
  );
}

function isBucket(value: unknown): value is VatBucket {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const bucket = value as Record<string, unknown>;
  return (
    Object.keys(bucket).sort().join(',') === BUCKET_KEYS &&
    hasBucketText(bucket) &&
    hasBucketMoney(bucket)
  );
}

function bucketsBalance(bucket: VatBucket): boolean {
  return (
    moneyCents(bucket.net)! + moneyCents(bucket.vat)! ===
    moneyCents(bucket.gross)!
  );
}

function parseBreakdown(
  raw: string,
  issues: ImportRowIssue[],
): VatBucket[] | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    value = null;
  }
  if (!Array.isArray(value) || !value.every(isBucket)) {
    issues.push(
      invalidIssue(
        'vat_breakdown',
        'vat_breakdown must be a valid bucket array',
      ),
    );
    return null;
  }
  const keys = value.map((b) => `${b.tax_code}|${b.vat_rate}|${b.vat_note}`);
  if (new Set(keys).size !== keys.length || !value.every(bucketsBalance)) {
    issues.push(
      invalidIssue('vat_breakdown', 'vat_breakdown buckets are not consistent'),
    );
    return null;
  }
  return value;
}

type Totals = { net_total: string; vat_total: string; gross_total: string };

function checkHeaderSums(
  cents: { net: bigint; vat: bigint; gross: bigint },
  docType: string,
  issues: ImportRowIssue[],
): void {
  if (cents.net + cents.vat !== cents.gross) {
    issues.push(
      invalidIssue(
        'gross_total',
        'gross_total must equal net_total + vat_total',
      ),
    );
  }
  const zeroRequired = docType === 'VEHICLE_HISTORY_SUMMARY';
  if (zeroRequired && (cents.net !== 0n || cents.vat !== 0n)) {
    issues.push(invalidIssue('net_total', 'a history summary has zero totals'));
  }
}

function breakdownMatches(
  breakdown: VatBucket[],
  cents: { net: bigint; vat: bigint; gross: bigint },
): boolean {
  if (breakdown.length === 0) {
    return cents.net === 0n && cents.vat === 0n && cents.gross === 0n;
  }
  const sum = (key: 'net' | 'vat' | 'gross') =>
    breakdown.reduce((acc, b) => acc + moneyCents(b[key])!, 0n);
  return (
    sum('net') === cents.net &&
    sum('vat') === cents.vat &&
    sum('gross') === cents.gross
  );
}

function checkTotals(
  totals: Totals,
  breakdown: VatBucket[] | null,
  docType: string,
  issues: ImportRowIssue[],
): void {
  const net = moneyCents(totals.net_total);
  const vat = moneyCents(totals.vat_total);
  const gross = moneyCents(totals.gross_total);
  if (net === null || vat === null || gross === null) {
    return;
  }
  const cents = { net, vat, gross };
  checkHeaderSums(cents, docType, issues);
  if (breakdown !== null && !breakdownMatches(breakdown, cents)) {
    issues.push(
      invalidIssue(
        'vat_breakdown',
        'vat_breakdown must sum to the header totals',
      ),
    );
  }
}

function checkDocDate(
  raw: string,
  cutoverDate: string | undefined,
  issues: ImportRowIssue[],
): string {
  const day = parseIsoDay(raw);
  if (raw === '') {
    issues.push(requiredIssue('doc_date'));
  } else if (day === null) {
    issues.push(invalidIssue('doc_date', 'doc_date must be a YYYY-MM-DD date'));
  } else if (cutoverDate && day > cutoverDate) {
    issues.push(invalidIssue('doc_date', 'doc_date is after the cutover date'));
  }
  return day ?? raw;
}

/** Due date as the source states it; blank stays null, nothing is derived from payment terms. */
function parseDueDate(
  raw: string,
  docType: string,
  issues: ImportRowIssue[],
): string | null {
  const invoiceTypes: readonly string[] =
    LEGACY_DOC_TYPES_BY_ENTITY[ImportEntityType.LEGACY_INVOICE];
  if (raw !== '' && !invoiceTypes.includes(docType)) {
    issues.push(
      invalidIssue(
        'due_date',
        'due_date is only allowed for INVOICE and CREDIT_MEMO',
      ),
    );
  }
  return optionalDay(raw, 'due_date', issues);
}

function parseCorrectedDocNo(
  raw: string,
  docType: string,
  issues: ImportRowIssue[],
): string | null {
  if (raw !== '' && docType !== 'CREDIT_MEMO') {
    issues.push(
      invalidIssue(
        'corrected_doc_no',
        'corrected_doc_no is only allowed for CREDIT_MEMO',
      ),
    );
  }
  return raw || null;
}

export function normalizeLegacyDocumentRow(
  record: Record<string, string>,
  mapping: Record<string, string>,
  options: { cutoverDate?: string } = {},
): Normalized<NormalizedLegacyDocument> {
  const issues: ImportRowIssue[] = [];
  const { text, required } = cellReader(record, mapping, issues);
  const source = sourceRow(record);
  const docType = parseEnum(
    text('doc_type'),
    Object.values(LEGACY_DOC_TYPES_BY_ENTITY).flat(),
    'doc_type',
    issues,
  );
  const detail = parseEnum(
    text('detail_level'),
    ['LINES', 'SUMMARY'],
    'detail_level',
    issues,
  );
  const currency = parseEnum(text('currency'), ['EUR'], 'currency', issues);
  const hold = parseBool(text('legal_hold'));
  if (hold === null) {
    issues.push(invalidIssue('legal_hold', 'legal_hold must be true or false'));
  }
  const money = (field: string) => parseMoneyField(text(field), field, issues);
  const totals = {
    net_total: money('net_total'),
    vat_total: money('vat_total'),
    gross_total: money('gross_total'),
  };
  const breakdown = parseBreakdown(text('vat_breakdown'), issues);
  checkTotals(totals, breakdown, docType, issues);
  const summaryText = optional(record, mapping, 'summary_text');
  if (detail === 'SUMMARY' && !summaryText) {
    issues.push(requiredIssue('summary_text'));
  }
  const row: NormalizedLegacyDocument = {
    record_kind: 'DOCUMENT',
    external_id: required('external_id'),
    doc_type: docType,
    origin: parseEnum(text('origin'), LEGACY_ORIGINS, 'origin', issues),
    doc_no: required('doc_no'),
    doc_date: checkDocDate(text('doc_date'), options.cutoverDate, issues),
    due_date: parseDueDate(text('due_date'), docType, issues),
    order_no: optional(record, mapping, 'order_no'),
    legal_entity_code: required('legal_entity_code'),
    site_code: optional(record, mapping, 'site_code'),
    customer_external_id: optional(record, mapping, 'customer_external_id'),
    bill_to_customer_external_id: optional(
      record,
      mapping,
      'bill_to_customer_external_id',
    ),
    vehicle_external_id: optional(record, mapping, 'vehicle_external_id'),
    vin_snapshot: optional(record, mapping, 'vin_snapshot'),
    mileage: parseMileage(text('mileage'), issues),
    currency,
    ...totals,
    vat_breakdown: breakdown ?? [],
    detail_level: detail as 'LINES' | 'SUMMARY',
    summary_text: summaryText,
    pdf_asset_name: optional(record, mapping, 'pdf_asset_name'),
    legal_hold: hold === true,
    corrected_doc_no: parseCorrectedDocNo(
      text('corrected_doc_no'),
      docType,
      issues,
    ),
    payload_sha256: hashSourceRow(source),
    source_row: source,
  };
  return { row: issues.length > 0 ? null : row, issues };
}

function isZeroMoney(raw: string): boolean {
  return moneyCents(raw) === 0n;
}

type LineAmounts = Pick<
  NormalizedLegacyLine,
  | 'line_type'
  | 'quantity'
  | 'unit_price'
  | 'net'
  | 'vat'
  | 'gross'
  | 'vat_rate'
  | 'discount_pct'
>;

const isZeroQty = (raw: string) => /^-?0\.000$/.test(raw);

function checkTextLine(line: LineAmounts, issues: ImportRowIssue[]): void {
  const zero =
    isZeroQty(line.quantity) &&
    [line.unit_price, line.net, line.vat, line.gross].every(isZeroMoney) &&
    Number(line.vat_rate) === 0 &&
    Number(line.discount_pct) === 0;
  if (!zero) {
    issues.push(invalidIssue('quantity', 'a TEXT line has zero amounts'));
  }
}

function checkFinancialLine(
  line: LineAmounts,
  net: bigint,
  issues: ImportRowIssue[],
): void {
  if (isZeroQty(line.quantity)) {
    issues.push(invalidIssue('quantity', 'quantity must not be zero'));
  } else if (net !== 0n && line.quantity.startsWith('-') !== net < 0n) {
    issues.push(invalidIssue('net', 'quantity and net have different signs'));
  }
}

function checkLineAmounts(line: LineAmounts, issues: ImportRowIssue[]): void {
  const net = moneyCents(line.net);
  const vat = moneyCents(line.vat);
  const gross = moneyCents(line.gross);
  if (net === null || vat === null || gross === null) {
    return;
  }
  if (net + vat !== gross) {
    issues.push(invalidIssue('gross', 'gross must equal net + vat'));
  }
  if (line.line_type === 'TEXT') {
    checkTextLine(line, issues);
  } else {
    checkFinancialLine(line, net, issues);
  }
}

function parseSignedQty(raw: string, issues: ImportRowIssue[]): string {
  if (!SIGNED_QTY.test(raw)) {
    issues.push(
      invalidIssue('quantity', 'quantity must have exactly 3 decimals'),
    );
  }
  return raw;
}

function parsePct(
  raw: string,
  field: string,
  issues: ImportRowIssue[],
): string {
  if (!PCT.test(raw)) {
    issues.push(invalidIssue(field, `${field} must be 0.00-100.00`));
  }
  return raw;
}

function parseLineNo(raw: string, issues: ImportRowIssue[]): number {
  const value = /^[1-9]\d{0,9}$/.test(raw) ? Number(raw) : Number.NaN;
  if (!(value >= 1 && value <= MAX_INT)) {
    issues.push(invalidIssue('line_no', 'line_no must be 1-2147483647'));
    return 0;
  }
  return value;
}

function costBearer(label: string | null): string | null {
  const upper = label?.toUpperCase() ?? '';
  return (COST_BEARERS as readonly string[]).includes(upper) ? upper : null;
}

export function normalizeLegacyLineRow(
  record: Record<string, string>,
  mapping: Record<string, string>,
): Normalized<NormalizedLegacyLine> {
  const issues: ImportRowIssue[] = [];
  const { text, required } = cellReader(record, mapping, issues);
  const money = (field: string) => parseMoneyField(text(field), field, issues);
  const source = sourceRow(record);
  const label = optional(record, mapping, 'cost_bearer_label');
  const row: NormalizedLegacyLine = {
    record_kind: 'LINE',
    external_id: required('external_id'),
    document_external_id: required('document_external_id'),
    line_no: parseLineNo(text('line_no'), issues),
    line_type: parseEnum(
      text('line_type'),
      LEGACY_LINE_TYPES,
      'line_type',
      issues,
    ),
    job_no: optional(record, mapping, 'job_no'),
    job_text: optional(record, mapping, 'job_text'),
    code: text('code'),
    description: required('description'),
    quantity: parseSignedQty(text('quantity'), issues),
    unit: required('unit'),
    unit_price: money('unit_price'),
    discount_pct: parsePct(text('discount_pct'), 'discount_pct', issues),
    net: money('net'),
    vat_rate: parsePct(text('vat_rate'), 'vat_rate', issues),
    vat: money('vat'),
    gross: money('gross'),
    tax_code: optional(record, mapping, 'tax_code'),
    vat_note: optional(record, mapping, 'vat_note'),
    cost_bearer: costBearer(label),
    cost_bearer_label: label,
    payload_sha256: hashSourceRow(source),
    source_row: source,
  };
  if (issues.length === 0) {
    checkLineAmounts(row, issues);
  }
  return issues.length > 0 ? { row: null, issues } : { row, issues };
}
