import iconv from 'iconv-lite';
import type {
  OrderFileColumn,
  OrderFileIssue,
  OrderFileIssueCode,
  OrderFileSpec,
  OrderRow,
} from './order-file.format.js';

export interface OrderFileResult {
  content: Buffer;
  /** Any issue means the file must not be handed out. */
  issues: OrderFileIssue[];
}

/**
 * The common interface of all order file formats. The free setup is the first implementation; a programmed
 * format of a brand is added to `ORDER_FILE_FORMATTERS` without touching the order page.
 */
export interface OrderFileFormatter {
  extension(spec: OrderFileSpec): string;
  render(rows: readonly OrderRow[], spec: OrderFileSpec): OrderFileResult;
}

export const CONFIGURABLE_FORMAT_KIND = 'CONFIGURABLE';

const FORMULA_START = /^\s*[=+\-@]/;
/** Fields whose value must reach the portal unchanged; a formula start refuses the file. */
const IDENTIFIERS = new Set([
  'customerNumber',
  'orderNumber',
  'lineNumber',
  'partNumber',
  'quantity',
  'wantedDate',
  'reference',
]);

function formatDay(date: Date, format: string): string {
  const day = String(date.getUTCDate()).padStart(2, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const year = String(date.getUTCFullYear());
  if (format === 'YYYY-MM-DD') return `${year}-${month}-${day}`;
  if (format === 'YYYYMMDD') return `${year}${month}${day}`;
  return `${day}.${month}.${year}`;
}

const wantedDate = (row: OrderRow, column: OrderFileColumn) =>
  row.wantedDate
    ? formatDay(row.wantedDate, column.dateFormat ?? 'DD.MM.YYYY')
    : '';

const partNumber = (row: OrderRow, column: OrderFileColumn) =>
  column.stripSeparators
    ? row.partNumber.replace(/[\s.]/g, '')
    : row.partNumber;

/** Fields that are not printed as they are stored. */
const PRINTED: Partial<
  Record<
    OrderFileColumn['field'],
    (row: OrderRow, column: OrderFileColumn) => string
  >
> = {
  fixed: (_row, column) => column.text ?? '',
  wantedDate,
  quantity: (row, column) =>
    row.quantity.replace('.', column.decimalSeparator ?? ','),
  partNumber,
};

function rawValue(row: OrderRow, column: OrderFileColumn): string {
  const print = PRINTED[column.field];
  return print
    ? print(row, column)
    : (row[column.field as keyof OrderRow] as string);
}

function fits(value: string, charset: string): boolean {
  if (charset.startsWith('utf-8')) return true;
  const encoding = charset === 'windows-1252' ? 'win1252' : 'latin1';
  return iconv.decode(iconv.encode(value, encoding), encoding) === value;
}

function pad(value: string, column: OrderFileColumn, fixed: boolean): string {
  if (!column.length) return value;
  const side = column.pad && column.pad !== 'none' ? column.pad : null;
  if (!side && !fixed) return value;
  const char = column.padChar || ' ';
  return side === 'left'
    ? value.padStart(column.length, char)
    : value.padEnd(column.length, char);
}

/** What is wrong with the value of the field itself, whatever the file type. */
function fieldIssue(
  value: string,
  row: OrderRow,
  column: OrderFileColumn,
  spec: OrderFileSpec,
): OrderFileIssueCode | undefined {
  if (column.field === 'partNumber' && !value) return 'MISSING_PART_NUMBER';
  const fraction = column.field === 'quantity' && !/^\d+$/.test(row.quantity);
  return fraction && spec.wholeQuantities ? 'NOT_WHOLE' : undefined;
}

/** Whether the value goes into its column uncut and unchanged. */
function fitIssue(
  value: string,
  column: OrderFileColumn,
  spec: OrderFileSpec,
): OrderFileIssueCode | undefined {
  if (column.length && [...value].length > column.length) return 'TOO_LONG';
  return fits(value, spec.charset) ? undefined : 'BAD_CHARACTER';
}

function cell(
  row: OrderRow,
  column: OrderFileColumn,
  spec: OrderFileSpec,
): { value: string; issue?: OrderFileIssueCode } {
  // A control character would break the line structure of the file.
  let value = rawValue(row, column).replace(/\p{Cc}+/gu, ' ');
  const issue = fieldIssue(value, row, column, spec);
  if (issue) return { value, issue };
  if (spec.fileType === 'CSV' && FORMULA_START.test(value)) {
    if (IDENTIFIERS.has(column.field)) return { value, issue: 'FORMULA' };
    value = `'${value}`;
  }
  const misfit = fitIssue(value, column, spec);
  if (misfit) return { value, issue: misfit };
  return { value: pad(value, column, spec.fileType === 'FIXED') };
}

function csvCell(value: string, delimiter: string): string {
  return value.includes(delimiter) || value.includes('"')
    ? `"${value.replaceAll('"', '""')}"`
    : value;
}

function joinLine(values: string[], spec: OrderFileSpec): string {
  return spec.fileType === 'CSV'
    ? values.map((value) => csvCell(value, spec.delimiter)).join(spec.delimiter)
    : values.join('');
}

function headerLine(spec: OrderFileSpec): string {
  return joinLine(
    spec.columns.map((column) => {
      const title = column.header || column.field;
      if (spec.fileType === 'CSV') {
        return FORMULA_START.test(title) ? `'${title}` : title;
      }
      const width = column.length ?? title.length;
      return title.slice(0, width).padEnd(width, ' ');
    }),
    spec,
  );
}

function encode(text: string, charset: string): Buffer {
  if (charset === 'utf-8') return Buffer.from(text, 'utf8');
  if (charset === 'utf-8-bom') return Buffer.from(`\uFEFF${text}`, 'utf8');
  return iconv.encode(text, charset === 'windows-1252' ? 'win1252' : 'latin1');
}

export const configurableFormatter: OrderFileFormatter = {
  extension: (spec) => (spec.fileType === 'CSV' ? 'csv' : 'txt'),
  render(rows, spec) {
    const issues: OrderFileIssue[] = [];
    const lines = spec.header ? [headerLine(spec)] : [];
    for (const row of rows) {
      const values = spec.columns.map((column) => {
        const { value, issue } = cell(row, column, spec);
        if (issue) {
          issues.push({
            line: Number(row.lineNumber),
            field: column.field,
            code: issue,
          });
        }
        return value;
      });
      lines.push(joinLine(values, spec));
    }
    const end = spec.lineEnd === 'LF' ? '\n' : '\r\n';
    return {
      content: encode(
        lines.map((line) => `${line}${end}`).join(''),
        spec.charset,
      ),
      issues,
    };
  },
};

export const ORDER_FILE_FORMATTERS: Readonly<
  Record<string, OrderFileFormatter>
> = { [CONFIGURABLE_FORMAT_KIND]: configurableFormatter };
