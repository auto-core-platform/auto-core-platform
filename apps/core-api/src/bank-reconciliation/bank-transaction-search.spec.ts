import {
  bankTransactionSearchWhere,
  bookingDateWhere,
  parseSearchAmount,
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
    expect(bankTransactionSearchWhere('  ')).toEqual([]);
    expect(bankTransactionSearchWhere(undefined)).toEqual([]);
  });

  it('adds an exact amount match only for numeric terms', () => {
    const [text, numeric] = bankTransactionSearchWhere('huber 250');
    expect((text as { OR: unknown[] }).OR).toHaveLength(3);
    expect((numeric as { OR: unknown[] }).OR).toHaveLength(4);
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
    const [clause] = bankTransactionSearchWhere(term);
    expect(JSON.stringify(clause)).toContain(
      JSON.stringify({ contains: escaped, mode: 'insensitive' }),
    );
  });
});
