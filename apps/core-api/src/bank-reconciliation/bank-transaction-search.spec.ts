import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  bankTransactionSearchWhere,
  bookingDateWhere,
  hasAmountTerm,
  parseSearchAmount,
  unallocatedRemainder,
} from './bank-transaction-search.js';

describe('parseSearchAmount', () => {
  it.each([
    ['250', '250'],
    ['250,00', '250.00'],
    ['250.5', '250.5'],
    ['2.326,80', '2326.80'],
    ['€ 2.326,80', '2326.80'],
    ['2 326,80', '2326.80'],
    ['huber', null],
    ['RE-2026-1', null],
  ])('%s -> %s', (input, expected) => {
    expect(parseSearchAmount(input)).toBe(expected);
  });
});

describe('bankTransactionSearchWhere', () => {
  it('is empty without a term', () => {
    expect(bankTransactionSearchWhere('  ', 't1')).toEqual([]);
    expect(bankTransactionSearchWhere(undefined, 't1')).toEqual([]);
  });

  it('adds an exact amount match only for numeric terms', () => {
    const [text, numeric] = bankTransactionSearchWhere('huber 250', 't1');
    expect((text as { OR: unknown[] }).OR).toHaveLength(4);
    expect((numeric as { OR: unknown[] }).OR).toHaveLength(7);
  });
});

describe('allocated invoice and remainder search', () => {
  it('scopes the invoice and customer match to the tenant and settled bank payments', () => {
    const [clause] = bankTransactionSearchWhere('RE-2026-0076', 't1');
    const json = JSON.stringify(clause);
    expect(json).toContain('"invoice_number":{"contains":"RE-2026-0076"');
    expect(json).toContain('"status":"SETTLED"');
    expect(json.match(/"tenant_id":"t1"/g)).toHaveLength(3);
  });

  it('matches the open remainder of a partially allocated transaction', () => {
    const remainder = unallocatedRemainder({
      amount: new Prisma.Decimal('156.80'),
      payments: [{ amount: new Prisma.Decimal('120.00') }],
    });
    const [clause] = bankTransactionSearchWhere('36,80', 't1', [
      { id: 'partial', remainder },
      { id: 'other', remainder: new Prisma.Decimal('1.00') },
    ]);
    expect((clause as { OR: unknown[] }).OR).toContainEqual({
      id: { in: ['partial'] },
    });
    expect(hasAmountTerm('huber 36,80')).toBe(true);
    expect(hasAmountTerm('huber')).toBe(false);
  });
});

describe('bookingDateWhere', () => {
  it('builds an inclusive range', () => {
    expect(bookingDateWhere('2026-11-01', '2026-11-30')).toEqual({
      booking_date: {
        gte: new Date('2026-11-01T00:00:00.000Z'),
        lte: new Date('2026-11-30T00:00:00.000Z'),
      },
    });
    expect(bookingDateWhere(undefined, undefined)).toEqual({});
  });
});

describe('bankTransactionSearchWhere wildcards', () => {
  it.each([
    ['%', '\\%'],
    ['_', '\\_'],
  ])('matches %s literally', (term, escaped) => {
    const [clause] = bankTransactionSearchWhere(term, 't1');
    expect(JSON.stringify(clause)).toContain(
      JSON.stringify({ contains: escaped, mode: 'insensitive' }),
    );
  });
});
