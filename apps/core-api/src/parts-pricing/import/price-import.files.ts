import { parseCsvFile } from '../../import/csv-parse.util.js';

/** The files of the import and the columns each needs. Other columns are ignored. */
export const PRICE_IMPORT_FILES = {
  parts_groups: ['code', 'name'],
  parts_price_lists: ['code', 'name'],
  parts_price_list_items: [
    'price_list_external_id',
    'part_external_id',
    'price',
    'valid_from',
  ],
  parts_price_groups: ['external_id', 'code', 'name'],
  parts_price_rules: ['group_external_id', 'sequence', 'name', 'basis'],
  parts: ['external_id', 'part_group_code'],
  customers: ['external_id'],
} as const;

export type PriceImportFile = keyof typeof PRICE_IMPORT_FILES;

export type PriceImportRow = {
  /** Line in the file, the header being line 1. */
  line: number;
  cells: Record<string, string>;
};

export type PriceImportTables = Partial<
  Record<PriceImportFile, PriceImportRow[]>
>;

export type PriceImportIssue = {
  file: PriceImportFile;
  row: number;
  reason: PriceImportIssueCode;
  value: string;
};

export type PriceImportIssueCode =
  | 'MISSING_COLUMN'
  | 'MISSING_VALUE'
  | 'TOO_MANY_ROWS'
  | 'DUPLICATE'
  | 'INVALID_NUMBER'
  | 'INVALID_DATE'
  | 'UNSUPPORTED_RULE'
  | 'UNKNOWN_BRAND'
  | 'UNKNOWN_PART_GROUP'
  | 'UNKNOWN_REVENUE_GROUP'
  | 'UNKNOWN_PRICE_LIST'
  | 'UNKNOWN_GROUP'
  | 'UNKNOWN_PART'
  | 'UNKNOWN_CUSTOMER'
  | 'EXPIRED_RULE';

export const MAX_PRICE_IMPORT_ROWS = 20_000;

/** One CSV file as rows keyed by lower-case column name; empty lines are skipped. */
export function readPriceImportFile(
  file: PriceImportFile,
  buffer: Buffer,
  issues: PriceImportIssue[],
): PriceImportRow[] {
  const parsed = parseCsvFile(buffer);
  const headers = parsed.headers.map((h) => h.trim().toLowerCase());
  const missing = PRICE_IMPORT_FILES[file].filter((c) => !headers.includes(c));
  for (const column of missing) {
    issues.push({ file, row: 1, reason: 'MISSING_COLUMN', value: column });
  }
  if (parsed.rows.length > MAX_PRICE_IMPORT_ROWS) {
    issues.push({ file, row: 1, reason: 'TOO_MANY_ROWS', value: '' });
    return [];
  }
  if (missing.length > 0) return [];
  return parsed.rows
    .map((row, index) => ({
      line: index + 2,
      cells: Object.fromEntries(
        headers.map((header, i) => [header, (row[i] ?? '').trim()]),
      ),
    }))
    .filter((row) => Object.values(row.cells).some(Boolean));
}
