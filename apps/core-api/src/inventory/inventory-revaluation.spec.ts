import { Prisma } from '@prisma/client';
import { applyRevaluation } from './inventory-valuation.math.js';
import { splitReversal, splitRevaluation } from './inventory-revaluation.js';

import Decimal = Prisma.Decimal;

const d = (value: string | number) => new Decimal(value);
const pool = (average: number | string | null, quantity: number) => ({
  averageUnitCost: average === null ? null : d(average),
  valuedQuantity: d(quantity),
});
/** 12 pieces ordered at 5.00 and billed at 9.00. */
const dearer = { units: d(12), stockableTotal: d(48), total: d(48) };
const amounts = (split: ReturnType<typeof splitRevaluation>) => [
  split.stockAmount.toFixed(2),
  split.priceDifference.toFixed(2),
];

describe('supplier bill revaluation (AUT-3275)', () => {
  it('books everything on the stock while all billed pieces are there', () => {
    expect(amounts(splitRevaluation(pool(5, 12), dearer))).toEqual([
      '48.00',
      '0.00',
    ]);
  });

  it('books 20 on the stock and 28 as price difference with 5 of 12 left', () => {
    expect(amounts(splitRevaluation(pool(5, 5), dearer))).toEqual([
      '20.00',
      '28.00',
    ]);
  });

  it('raises 420 over 22 pieces to 468 and the average to 21.2727', () => {
    const before = pool('19.0909', 22);
    const split = splitRevaluation(before, dearer);
    const after = applyRevaluation(before, split.stockAmount);
    expect(after.averageUnitCost!.toFixed(4)).toBe('21.2727');
    expect(
      applyRevaluation(after, split.stockAmount.neg()).averageUnitCost!.toFixed(
        4,
      ),
    ).toBe('19.0909');
  });

  it('lowers the value for a cheaper bill, never below zero', () => {
    const cheaper = { units: d(12), stockableTotal: d(-24), total: d(-24) };
    expect(amounts(splitRevaluation(pool(5, 12), cheaper))).toEqual([
      '-24.00',
      '0.00',
    ]);
    expect(amounts(splitRevaluation(pool(1, 12), cheaper))).toEqual([
      '-12.00',
      '-12.00',
    ]);
  });

  it('books a price difference only when there is no valued stock', () => {
    expect(amounts(splitRevaluation(pool(null, 0), dearer))).toEqual([
      '0.00',
      '48.00',
    ]);
    expect(amounts(splitRevaluation(pool(5, 0), dearer))).toEqual([
      '0.00',
      '48.00',
    ]);
  });

  it('takes back the stored amounts and moves what was sold since to the price difference', () => {
    const booked = {
      quantity: d(12),
      stockAmount: d(48),
      priceDifference: d(0),
    };
    expect(amounts(splitReversal(pool(9, 12), booked))).toEqual([
      '-48.00',
      '0.00',
    ]);
    expect(amounts(splitReversal(pool(9, 3), booked))).toEqual([
      '-12.00',
      '-36.00',
    ]);
    expect(amounts(splitReversal(pool(null, 0), booked))).toEqual([
      '0.00',
      '-48.00',
    ]);
  });

  it('leaves a pool without average or quantity alone', () => {
    expect(applyRevaluation(pool(null, 3), d(10)).averageUnitCost).toBeNull();
    expect(
      applyRevaluation(pool(4, 0), d(10)).averageUnitCost!.toFixed(2),
    ).toBe('4.00');
  });
});
