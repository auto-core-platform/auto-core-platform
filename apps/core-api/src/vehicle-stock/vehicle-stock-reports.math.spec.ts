import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  calculateAskingProfit,
  averageDaysInStock,
  calculateGrossMargin,
  calculateMarginPercent,
  daysInStock,
  stockDayStartAtOffset,
  pickAskingPrice,
  stockAgeBucket,
} from './vehicle-stock-reports.math.js';
import { costBasis } from './vehicle-cost.js';

describe('vehicle stock report calculations', () => {
  it.each([
    [0, '0_30'],
    [30, '0_30'],
    [31, '31_60'],
    [60, '31_60'],
    [61, '61_90'],
    [90, '61_90'],
    [91, '91_180'],
    [180, '91_180'],
    [181, 'over_180'],
  ] as const)('places %i days in bucket %s', (days, bucket) => {
    expect(stockAgeBucket(days)).toBe(bucket);
  });

  it('keeps a vehicle with no stock-in date and no age bucket', () => {
    expect(daysInStock(null, new Date('2026-10-06T12:00:00Z'))).toBeNull();
    expect(stockAgeBucket(null)).toBeNull();
  });

  it('counts calendar days in Vienna time from the stock-in date', () => {
    // 2026-10-01T23:00Z is 02.10. 01:00 Vienna (CEST); asOf is 06.10. 03:00 Vienna.
    expect(
      daysInStock(
        new Date('2026-10-01T23:00:00Z'),
        new Date('2026-10-06T01:00:00Z'),
      ),
    ).toBe(4);
  });

  it('counts a stock-in at 00:30 Vienna as 0 days on the same Vienna day (class 0-30)', () => {
    // 06.12. 00:30 Vienna (CET) = 05.12. 23:30 UTC; query 06.12. 10:00 Vienna.
    const days = daysInStock(
      new Date('2026-12-05T23:30:00Z'),
      new Date('2026-12-06T09:00:00Z'),
    );
    expect(days).toBe(0);
    expect(stockAgeBucket(days)).toBe('0_30');
  });

  it('rolls the day over at Vienna midnight for the query instant', () => {
    const stockIn = new Date('2026-12-05T10:00:00Z');
    expect(daysInStock(stockIn, new Date('2026-12-05T22:59:00Z'))).toBe(0);
    expect(daysInStock(stockIn, new Date('2026-12-05T23:00:00Z'))).toBe(1);
  });

  it.each([30, 60, 90, 180])(
    'keeps filter boundary %i and the row value consistent at Vienna midnight',
    (limit) => {
      const asOf = new Date('2026-12-06T09:00:00Z');
      const start = stockDayStartAtOffset(limit, asOf);
      const lastMomentBefore = new Date(start.getTime() - 1);
      // Filter `gte start` means "at most `limit` days" for the row value.
      expect(daysInStock(start, asOf)).toBe(limit);
      expect(daysInStock(lastMomentBefore, asOf)).toBe(limit + 1);
    },
  );

  it('places the day start across the DST change in Vienna time', () => {
    // 90 days before 06.12. (CET) is 07.09. (CEST): midnight = 06.09. 22:00Z.
    expect(
      stockDayStartAtOffset(90, new Date('2026-12-06T09:00:00Z')).toISOString(),
    ).toBe('2026-09-06T22:00:00.000Z');
    expect(
      stockDayStartAtOffset(0, new Date('2026-12-05T23:30:00Z')).toISOString(),
    ).toBe('2026-12-05T23:00:00.000Z');
  });

  it('includes workshop cost and adjustments in current cost basis', () => {
    const basis = costBasis([
      { entry_type: 'PURCHASE', amount: new Prisma.Decimal('10000.00') },
      { entry_type: 'WORKSHOP_COST', amount: new Prisma.Decimal('250.50') },
      { entry_type: 'ADJUSTMENT', amount: new Prisma.Decimal('49.50') },
      { entry_type: 'SALE', amount: new Prisma.Decimal('13000.00') },
    ]);

    expect(basis.toFixed(2)).toBe('10300.00');
  });

  it('calculates margin from the supplied immutable cost snapshot with Decimal precision', () => {
    const snapshot = new Prisma.Decimal('10000.00');
    const margin = calculateGrossMargin(
      new Prisma.Decimal('12499.99'),
      snapshot,
    );

    expect(margin.toFixed(2)).toBe('2499.99');
    expect(
      calculateMarginPercent(margin, new Prisma.Decimal('12499.99')).toFixed(2),
    ).toBe('20.00');
    expect(snapshot.toFixed(2)).toBe('10000.00');
  });

  it('calculates taxable margin VAT without floating-point arithmetic', () => {
    const gross = new Prisma.Decimal('2500.00')
      .mul(new Prisma.Decimal('20'))
      .div(new Prisma.Decimal('120'))
      .toDecimalPlaces(2);

    expect(gross.toFixed(2)).toBe('416.67');
  });

  describe('averageDaysInStock', () => {
    const asOf = new Date('2026-12-09T12:00:00Z');
    it.each([
      ['mixed dates', ['2026-12-09', '2026-12-04'], 2.5],
      ['ignores missing dates', ['2026-12-04', null, null], 5],
      [
        'rounds to one decimal',
        ['2026-12-09', '2026-12-09', '2026-12-08'],
        0.3,
      ],
      ['empty list', [], null],
      ['only missing dates', [null], null],
    ] as const)('%s', (_name, dates, expected) => {
      const parsed = dates.map((d) => (d ? new Date(`${d}T00:00:00Z`) : null));
      expect(averageDaysInStock(parsed, asOf)).toBe(expected);
    });
  });
});

describe('asking price helpers', () => {
  const rate = new Prisma.Decimal(20);

  it('prefers the listing price over the draft price and returns null without either', () => {
    const listing = new Prisma.Decimal('24990');
    const draft = new Prisma.Decimal('12000');
    expect(pickAskingPrice(listing, draft)).toEqual({
      price: listing,
      source: 'LISTING',
    });
    expect(pickAskingPrice(null, draft)).toEqual({
      price: draft,
      source: 'SALE_DRAFT',
    });
    expect(pickAskingPrice(undefined, undefined)).toBeNull();
  });

  it('calculates net minus cost under standard taxation', () => {
    expect(
      calculateAskingProfit(
        new Prisma.Decimal('12000'),
        new Prisma.Decimal('8000'),
        null,
        false,
        rate,
      )?.toFixed(2),
    ).toBe('2000.00');
  });

  it('deducts VAT on the margin only under margin taxation', () => {
    expect(
      calculateAskingProfit(
        new Prisma.Decimal('12000'),
        new Prisma.Decimal('10000'),
        new Prisma.Decimal('10000'),
        true,
        rate,
      )?.toFixed(2),
    ).toBe('1666.67');
    expect(
      calculateAskingProfit(
        new Prisma.Decimal('9000'),
        new Prisma.Decimal('10000'),
        new Prisma.Decimal('10000'),
        true,
        rate,
      )?.toFixed(2),
    ).toBe('-1000.00');
  });

  it('deducts the purchase price only from the taxed margin, never the other costs (AUT-3568)', () => {
    const profit = (purchasePrice: Prisma.Decimal | null) =>
      calculateAskingProfit(
        new Prisma.Decimal('16000'),
        new Prisma.Decimal('12400'),
        purchasePrice,
        true,
        rate,
      );
    expect(profit(new Prisma.Decimal('10000'))?.toFixed(2)).toBe('2600.00');
    expect(profit(null)).toBeNull();
  });
});
