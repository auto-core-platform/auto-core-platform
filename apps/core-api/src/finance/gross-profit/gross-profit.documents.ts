import { Prisma } from '@prisma/client';
import { calendarDateInTimeZone } from '../../sales/helpers/invoice-number.helpers.js';
import type { GrossProfitDocumentDto } from './gross-profit.dto.js';
import type { DocumentHeader } from './gross-profit.loader.js';
import type {
  GrossProfitEntry,
  GrossProfitRowKey,
} from './gross-profit.types.js';

const ZERO = new Prisma.Decimal(0);

function documentDay(
  entry: GrossProfitEntry,
  header: DocumentHeader,
  timezone: string,
): string {
  // Credit note dates are calendar days without a time.
  return entry.kind === 'invoice'
    ? calendarDateInTimeZone(header.date, timezone)
    : header.date.toISOString().slice(0, 10);
}

/** The documents behind one row, one line per document. */
export function documentsOfRow(
  entries: readonly GrossProfitEntry[],
  row: GrossProfitRowKey,
  headers: ReadonlyMap<string, DocumentHeader>,
  timezones: ReadonlyMap<string, string>,
): GrossProfitDocumentDto[] {
  const byDocument = new Map<string, GrossProfitEntry>();
  for (const entry of entries.filter((candidate) => candidate.row === row)) {
    const key = `${entry.kind}:${entry.id}`;
    const sum = byDocument.get(key);
    byDocument.set(
      key,
      sum
        ? {
            ...sum,
            revenue: sum.revenue.add(entry.revenue),
            knownRevenue: sum.knownRevenue.add(entry.knownRevenue),
            cost: sum.cost.add(entry.cost),
          }
        : entry,
    );
  }
  return [...byDocument]
    .map(([key, entry]) => {
      const header = headers.get(key) as DocumentHeader;
      const known = !entry.knownRevenue.isZero() || !entry.cost.isZero();
      return {
        id: entry.id,
        kind: entry.kind,
        number: header.number,
        date: documentDay(entry, header, timezones.get(key) as string),
        customer_name: header.customerName,
        revenue: entry.revenue.toFixed(2),
        cost: row === 'labour' || !known ? null : entry.cost.toFixed(2),
        gross_profit: entry.knownRevenue.sub(entry.cost).toFixed(2),
        revenue_without_cost: entry.revenue
          .sub(known ? entry.knownRevenue : ZERO)
          .toFixed(2),
      };
    })
    .sort(
      (left, right) =>
        left.date.localeCompare(right.date) ||
        left.number.localeCompare(right.number),
    );
}
