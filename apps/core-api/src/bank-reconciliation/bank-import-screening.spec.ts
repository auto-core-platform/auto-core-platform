import { describe, expect, it } from 'vitest';
import {
  latestAcceptedBookingDate,
  screenBankEntries,
  statementBookingPeriod,
  toImportWarnings,
} from './bank-import-screening.js';
import type { ParsedCamt053Entry } from './camt053.parser.js';

const NOW = new Date('2026-12-14T12:00:00.000Z');

function entry(over: Partial<ParsedCamt053Entry>): ParsedCamt053Entry {
  return {
    isCredit: true,
    amount: '20.00',
    currency: 'EUR',
    nonEur: false,
    bookingDate: '2026-12-14',
    valueDate: null,
    bankRef: 'REF',
    remitterName: null,
    remitterIban: null,
    referenceText: null,
    isReturnDebit: false,
    ...over,
  };
}

describe('screenBankEntries (AUT-2544)', () => {
  it('accepts today, yesterday and today + 1 day', () => {
    expect(latestAcceptedBookingDate(NOW)).toBe('2026-12-15');
    const result = screenBankEntries(
      [
        entry({ bankRef: 'A', bookingDate: '2026-12-13' }),
        entry({ bankRef: 'B', bookingDate: '2026-12-14' }),
        entry({ bankRef: 'C', bookingDate: '2026-12-15' }),
      ],
      NOW,
    );
    expect(result.accepted.map((e) => e.bankRef)).toEqual(['A', 'B', 'C']);
    expect(result.warnings).toEqual([]);
  });

  it('skips a booking later than today + 1 day with a warning and keeps the rest', () => {
    const result = screenBankEntries(
      [
        entry({ bankRef: 'OK' }),
        entry({ bankRef: 'FUTURE', bookingDate: '2026-12-16' }),
      ],
      NOW,
    );
    expect(result.accepted.map((e) => e.bankRef)).toEqual(['OK']);
    expect(result.rejectedFutureCount).toBe(1);
    expect(result.warnings).toEqual([
      {
        code: 'future_date',
        entry: 2,
        bankRef: 'FUTURE',
        bookingDate: '2026-12-16',
      },
    ]);
  });

  it('skips and counts 0.00 EUR entries, also dated in the future', () => {
    const result = screenBankEntries(
      [
        entry({ bankRef: 'ZERO', amount: '0.00' }),
        entry({ bankRef: 'ZERO-F', amount: '0.00', bookingDate: '2027-01-15' }),
        entry({ bankRef: 'OK' }),
      ],
      NOW,
    );
    expect(result.accepted.map((e) => e.bankRef)).toEqual(['OK']);
    expect(result.skippedZeroCount).toBe(2);
    expect(result.rejectedFutureCount).toBe(0);
  });

  it('uses the Vienna day around UTC midnight', () => {
    const lateUtc = new Date('2026-12-14T23:30:00.000Z');
    expect(latestAcceptedBookingDate(lateUtc)).toBe('2026-12-16');
  });
});

describe('statementBookingPeriod (AUT-2927)', () => {
  const statement = (periodTo: string | null, ...dates: string[]) => ({
    statementId: null,
    receivingIban: 'AT611904300234573201',
    periodFrom: null,
    periodTo,
    openingBalance: null,
    closingBalance: null,
    page: null,
    entries: dates.map((bookingDate) => entry({ bookingDate })),
    pendingCount: 0,
  });
  const days = (period: ReturnType<typeof statementBookingPeriod>) =>
    period && [period.from, period.to].map((d) => d.toISOString().slice(0, 10));

  it('ends at the last taken-over day, not at a rejected future booking', () => {
    const period = statementBookingPeriod(
      [statement('2026-12-23', '2026-12-10', '2026-12-14', '2026-12-23')],
      NOW,
    );
    expect(days(period)).toEqual(['2026-12-10', '2026-12-14']);
  });

  it('is empty when every booking is in the future', () => {
    expect(
      statementBookingPeriod([statement(null, '2026-12-23')], NOW),
    ).toBeNull();
  });
});

describe('toImportWarnings', () => {
  it('drops unknown shapes', () => {
    expect(toImportWarnings(null)).toEqual([]);
    expect(toImportWarnings([{ code: 'X' }, 3])).toEqual([]);
  });
});
