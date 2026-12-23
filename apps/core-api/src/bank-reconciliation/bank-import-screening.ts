import { viennaToday } from '../finance/receivables/receivables-bucket.js';
import type {
  ParsedCamt053Entry,
  ParsedCamt053Statement,
} from './camt053.parser.js';

export type BankImportWarningCode = 'future_date';

export type BankImportWarning = {
  code: BankImportWarningCode;
  /** 1-based position of the entry in the file. */
  entry: number;
  bankRef: string;
  bookingDate: string;
};

export type ScreenedBankEntries = {
  accepted: ParsedCamt053Entry[];
  skippedZeroCount: number;
  rejectedFutureCount: number;
  warnings: BankImportWarning[];
};

function addDays(isoDate: string, days: number): string {
  const ms = Date.parse(`${isoDate}T00:00:00.000Z`) + days * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Latest booking day an import accepts: today (Europe/Vienna) plus one day of
 * tolerance for banks that date bookings one day ahead.
 */
export function latestAcceptedBookingDate(now: Date = new Date()): string {
  return addDays(viennaToday(now), 1);
}

/**
 * Booking days the file covers: statement `FrToDt` plus every entry date
 * (duplicates included). Days after the latest accepted booking date are left
 * out: nothing from them was taken over (AUT-2927).
 */
export function statementBookingPeriod(
  statements: ParsedCamt053Statement[],
  now: Date = new Date(),
): { from: Date; to: Date } | null {
  const latest = latestAcceptedBookingDate(now);
  const days = statements
    .flatMap((stmt) => [
      stmt.periodFrom,
      stmt.periodTo,
      ...stmt.entries.map((entry) => entry.bookingDate),
    ])
    .filter((day): day is string => day !== null && day <= latest)
    .sort();
  if (days.length === 0) return null;
  return {
    from: new Date(`${days[0]}T00:00:00.000Z`),
    to: new Date(`${days[days.length - 1]}T00:00:00.000Z`),
  };
}

/**
 * AUT-2544: 0.00 EUR entries are skipped and counted; entries booked later than
 * today + 1 day are skipped with a warning (entry position and reference). The
 * remaining entries of the statement are imported.
 */
export function screenBankEntries(
  entries: ParsedCamt053Entry[],
  now: Date = new Date(),
): ScreenedBankEntries {
  const latest = latestAcceptedBookingDate(now);
  const accepted: ParsedCamt053Entry[] = [];
  const warnings: BankImportWarning[] = [];
  let skippedZeroCount = 0;
  entries.forEach((entry, index) => {
    if (Number(entry.amount) === 0) {
      skippedZeroCount += 1;
    } else if (entry.bookingDate > latest) {
      warnings.push({
        code: 'future_date',
        entry: index + 1,
        bankRef: entry.bankRef,
        bookingDate: entry.bookingDate,
      });
    } else {
      accepted.push(entry);
    }
  });
  return {
    accepted,
    skippedZeroCount,
    rejectedFutureCount: warnings.length,
    warnings,
  };
}

/** Reads the persisted warnings JSON back into typed entries; unknown shapes are dropped. */
export function toImportWarnings(value: unknown): BankImportWarning[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is BankImportWarning =>
      typeof item === 'object' &&
      item !== null &&
      (item as BankImportWarning).code === 'future_date' &&
      typeof (item as BankImportWarning).entry === 'number' &&
      typeof (item as BankImportWarning).bankRef === 'string' &&
      typeof (item as BankImportWarning).bookingDate === 'string',
  );
}
