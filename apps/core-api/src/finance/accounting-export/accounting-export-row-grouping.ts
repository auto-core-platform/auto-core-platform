import { Prisma } from '@prisma/client';
import { isBookingRowsPerLine } from '../accounting-profile/accounting-profile.serializer-params.js';
import type {
  AccountingExportBookingRow,
  AccountingExportDocumentKind,
} from './accounting-export.types.js';

const GROUPED_KINDS: ReadonlySet<AccountingExportDocumentKind> = new Set([
  'INVOICE',
  'CREDIT_NOTE',
  'CREDIT_NOTE_REVERSAL',
]);

const PER_LINE_FIELDS: ReadonlySet<string> = new Set([
  'lineId',
  'net',
  'tax',
  'gross',
]);

/** Everything but the line and its amounts: document, accounts, tax code, side, dates and text. */
function groupKey(row: AccountingExportBookingRow): string {
  return JSON.stringify(
    Object.entries(row)
      .filter(([field]) => !PER_LINE_FIELDS.has(field))
      .sort(([left], [right]) => left.localeCompare(right)),
  );
}

function sum(left: string, right: string): string {
  return new Prisma.Decimal(left).add(right).toFixed(2);
}

/**
 * AUT-2904: a sales document books one row per account, tax code and side, unless the profile asks for one row
 * per line. Applied to the rows of the file only: the manifest is built from the candidates and keeps every line.
 */
export function groupBookingRows(
  rows: AccountingExportBookingRow[],
  serializerParams: unknown,
): AccountingExportBookingRow[] {
  if (isBookingRowsPerLine(serializerParams)) {
    return rows;
  }
  const grouped = new Map<string, AccountingExportBookingRow>();
  rows.forEach((row, index) => {
    const key = GROUPED_KINDS.has(row.documentKind)
      ? groupKey(row)
      : String(index);
    const first = grouped.get(key);
    grouped.set(
      key,
      first
        ? {
            ...first,
            net: sum(first.net, row.net),
            tax: sum(first.tax, row.tax),
            gross: sum(first.gross, row.gross),
          }
        : row,
    );
  });
  return [...grouped.values()];
}
