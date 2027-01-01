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

/** The positions of the rows that share one row in the file, in file order. */
export function bookingRowGroups(
  rows: readonly AccountingExportBookingRow[],
  serializerParams: unknown,
): number[][] {
  const perLine = isBookingRowsPerLine(serializerParams);
  const grouped = new Map<string, number[]>();
  rows.forEach((row, index) => {
    const key =
      !perLine && GROUPED_KINDS.has(row.documentKind)
        ? groupKey(row)
        : String(index);
    grouped.set(key, [...(grouped.get(key) ?? []), index]);
  });
  return [...grouped.values()];
}

/**
 * AUT-2904: a sales document books one row per account, tax code and side, unless the profile asks for one row
 * per line. Applied to the rows of the file only: the manifest is built from the candidates and keeps every line.
 */
export function groupBookingRows(
  rows: AccountingExportBookingRow[],
  serializerParams: unknown,
): AccountingExportBookingRow[] {
  return bookingRowGroups(rows, serializerParams).map((group) =>
    group
      .map((index) => rows[index])
      .reduce((first, row) => ({
        ...first,
        net: sum(first.net, row.net),
        tax: sum(first.tax, row.tax),
        gross: sum(first.gross, row.gross),
      })),
  );
}
