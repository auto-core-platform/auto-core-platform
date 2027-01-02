import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { flagBelowCost, toFlaggedLines } from './sales-order-below-cost.js';

const d = (value: number) => new Prisma.Decimal(value);
const line = (quantity: number, total: number, cost: number | null) => ({
  quantity: d(quantity),
  total: d(total),
  catalog_item: { cost_price: cost === null ? null : d(cost) },
});

describe('sales order below cost flag (AUT-3378)', () => {
  it.each([
    ['a price under cost', line(1, 20, 35), true],
    ['a discounted value under cost', line(2, 63, 35), true],
    ['a free line of a part with a cost', line(1, 0, 35), true],
    ['a value at cost', line(2, 70, 35), false],
    ['a fractional quantity sold at cost', line(0.333, 11.67, 35.05), false],
    ['a part without cost', line(1, 0, null), false],
    ['a part with cost 0', line(1, 0, 0), false],
  ])('flags %s', (_name, input, expected) => {
    expect(flagBelowCost(input).below_cost).toBe(expected);
  });

  it('does not flag a free text line', () => {
    const free = { quantity: d(1), total: d(0), catalog_item: null };
    expect(flagBelowCost(free).below_cost).toBe(false);
  });

  it('drops the part, and with it the cost, from lines that only loaded it for the flag', () => {
    const [flagged] = toFlaggedLines([line(1, 20, 35)]);
    expect(flagged).toEqual({ quantity: d(1), total: d(20), below_cost: true });
  });
});
