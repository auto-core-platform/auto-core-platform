import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  bankRefLookupWhere,
  dedupeBankEntries,
  type ExistingBankBooking,
} from './bank-import-dedupe.js';
import type { ParsedCamt053Entry } from './camt053.parser.js';

function entry(
  overrides: Partial<ParsedCamt053Entry> = {},
): ParsedCamt053Entry {
  return {
    isCredit: true,
    amount: '100.00',
    currency: 'EUR',
    nonEur: false,
    bookingDate: '2026-12-01',
    valueDate: null,
    bankRef: '1',
    remitterName: null,
    remitterIban: null,
    referenceText: null,
    isReturnDebit: false,
    ...overrides,
  };
}

function stored(
  bankRef: string,
  overrides: Partial<ExistingBankBooking> = {},
): ExistingBankBooking {
  return {
    bank_ref: bankRef,
    booking_date: new Date('2026-12-01T00:00:00.000Z'),
    is_credit: true,
    amount: new Prisma.Decimal('100.00'),
    currency: 'EUR',
    ...overrides,
  };
}

describe('dedupeBankEntries', () => {
  it('imports four bookings from two statements that both number NtryRef 1, 2', () => {
    const first = dedupeBankEntries(
      [
        entry({ bankRef: '1', amount: '100.00' }),
        entry({ bankRef: '2', amount: '200.00' }),
      ],
      [],
    );
    expect(first.entries.map((e) => e.bankRef)).toEqual(['1', '2']);

    const second = dedupeBankEntries(
      [
        entry({ bankRef: '1', amount: '913.80', bookingDate: '2026-12-02' }),
        entry({ bankRef: '2', amount: '204.00', bookingDate: '2026-12-02' }),
      ],
      [stored('1'), stored('2', { amount: new Prisma.Decimal('200.00') })],
    );
    expect(second.duplicateCount).toBe(0);
    expect(second.entries).toHaveLength(2);
    expect(new Set(second.entries.map((e) => e.bankRef)).size).toBe(2);
    expect(second.entries.map((e) => e.bankRef)).not.toContain('1');
  });

  it('keeps both bookings with the same reference and different amounts in one file', () => {
    const result = dedupeBankEntries(
      [entry({ amount: '111.00' }), entry({ amount: '222.00' })],
      [],
    );
    expect(result.duplicateCount).toBe(0);
    expect(result.entries.map((e) => e.amount)).toEqual(['111.00', '222.00']);
    expect(new Set(result.entries.map((e) => e.bankRef)).size).toBe(2);
  });

  it('never drops a booking with the same reference but other date or direction', () => {
    const result = dedupeBankEntries(
      [
        entry({ bookingDate: '2026-12-05' }),
        entry({ isCredit: false }),
        entry({ currency: 'USD' }),
      ],
      [stored('1')],
    );
    expect(result.duplicateCount).toBe(0);
    expect(result.entries).toHaveLength(3);
  });

  it('treats the same statement and an overlapping statement as duplicates', () => {
    const existing = [
      stored('1'),
      stored('1#2026-12-01:C:222.00:EUR', {
        amount: new Prisma.Decimal('222.00'),
      }),
    ];
    const rerun = dedupeBankEntries(
      [entry({ amount: '222.00' }), entry({ amount: '100.00' })],
      existing,
    );
    expect(rerun.entries).toEqual([]);
    expect(rerun.duplicateCount).toBe(2);

    const overlap = dedupeBankEntries(
      [entry({ amount: '100.00' }), entry({ bankRef: '3', amount: '5.00' })],
      existing,
    );
    expect(overlap.duplicateCount).toBe(1);
    expect(overlap.entries.map((e) => e.bankRef)).toEqual(['3']);
  });

  it('drops an identical booking repeated inside one file', () => {
    const result = dedupeBankEntries([entry(), entry()], []);
    expect(result.entries).toHaveLength(1);
    expect(result.duplicateCount).toBe(1);
  });

  it('keeps the plain key of already imported rows', () => {
    const result = dedupeBankEntries(
      [entry({ amount: '7.00' })],
      [stored('1')],
    );
    expect(result.entries[0].bankRef).toBe('1#2026-12-01:C:7.00:EUR');
  });

  it('looks up plain and content-scoped keys', () => {
    expect(bankRefLookupWhere([entry()])).toEqual([
      { bank_ref: { in: ['1', '1#2026-12-01:C:100.00:EUR'] } },
    ]);
  });

  describe('AUT-2911 split collective booking', () => {
    const parts = [
      entry({
        bankRef: 'S/1',
        amount: '60.00',
        collectiveParent: { bankRef: 'S', amount: '100.00' },
      }),
      entry({
        bankRef: 'S/2',
        amount: '40.00',
        collectiveParent: { bankRef: 'S', amount: '100.00' },
      }),
    ];

    it('imports both payments the first time and none on re-import', () => {
      expect(dedupeBankEntries(parts, []).entries).toHaveLength(2);
      const again = dedupeBankEntries(parts, [
        stored('S/1', { amount: new Prisma.Decimal('60.00') }),
        stored('S/2', { amount: new Prisma.Decimal('40.00') }),
      ]);
      expect(again.entries).toHaveLength(0);
      expect(again.duplicateCount).toBe(2);
    });

    it('skips the payments when an old import stored the whole booking', () => {
      const result = dedupeBankEntries(parts, [stored('S')]);
      expect(result.entries).toHaveLength(0);
    });

    it('looks up the parent reference too', () => {
      expect(bankRefLookupWhere(parts)[0].bank_ref).toMatchObject({
        in: expect.arrayContaining(['S']),
      });
    });
  });
});
