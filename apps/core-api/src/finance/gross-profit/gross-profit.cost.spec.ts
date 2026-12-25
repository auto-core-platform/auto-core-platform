import { Prisma } from '@prisma/client';
import { describe, expect, it } from '@jest/globals';
import { shareInvoiceCost, shareLineCost } from './gross-profit.cost.js';
import { grossProfitPeriods } from './gross-profit.period.js';

const d = (value: number) => new Prisma.Decimal(value);
const issue = (quantity: number, cost: number | null) => ({
  quantity: d(quantity),
  cost_basis: cost === null ? null : d(cost),
});
const plain = (costs: ReturnType<typeof shareLineCost>) =>
  [...costs].map(([id, { cost, coverage }]) => [
    id,
    cost.toFixed(2),
    coverage.toFixed(2),
  ]);

describe('gross profit cost sharing (AUT-4519)', () => {
  it('takes a returned part back out of the cost of the line', () => {
    const costs = shareLineCost(
      [{ id: 'a', group: 'open', net: d(100) }],
      [issue(-3, 20), issue(1, 20)],
      d(2),
    );

    expect(plain(costs)).toEqual([['a', '40.00', '1.00']]);
  });

  it('covers only the share of the line that was issued with a cost', () => {
    const costs = shareLineCost(
      [{ id: 'a', group: 'open', net: d(100) }],
      [issue(-1, 20), issue(-1, null)],
      d(4),
    );

    expect(plain(costs)).toEqual([['a', '20.00', '0.25']]);
  });

  it('never counts an issue without a cost as free', () => {
    const costs = shareLineCost(
      [{ id: 'a', group: 'open', net: d(100) }],
      [issue(-2, null)],
      d(2),
    );

    expect(plain(costs)).toEqual([['a', '0.00', '0.00']]);
  });

  it('shares the cost of a split line by net, and repeats it for a re-billed round', () => {
    const costs = shareLineCost(
      [
        { id: 'customer', group: 'open', net: d(30) },
        { id: 'goodwill', group: 'open', net: d(70) },
        { id: 'credited', group: 'round-0', net: d(100) },
      ],
      [issue(-1, 50)],
      d(1),
    );

    expect(plain(costs).map(([id, cost]) => [id, cost])).toEqual([
      ['customer', '15.00'],
      ['goodwill', '35.00'],
      ['credited', '50.00'],
    ]);
  });

  it('splits an even share when every line of the split is free', () => {
    const costs = shareLineCost(
      [
        { id: 'a', group: 'open', net: d(0) },
        { id: 'b', group: 'open', net: d(0) },
      ],
      [issue(-1, 10)],
      d(1),
    );

    expect(plain(costs).map(([, cost]) => cost)).toEqual(['5.00', '5.00']);
  });

  it('shares a counter sale issue over its lines by quantity', () => {
    const costs = shareInvoiceCost(
      [
        { id: 'a', quantity: d(3) },
        { id: 'b', quantity: d(1) },
      ],
      [issue(-4, 10)],
    );

    expect(plain(costs)).toEqual([
      ['a', '30.00', '1.00'],
      ['b', '10.00', '1.00'],
    ]);
  });
});

describe('gross profit periods (AUT-4519)', () => {
  it('ends a running month today on both sides', () => {
    expect(grossProfitPeriods('2026-12', 'month', '2026-12-25')).toEqual({
      current: { from: '2026-12-01', to: '2026-12-25' },
      previous: { from: '2025-12-01', to: '2025-12-25' },
    });
  });

  it('starts the year in January for year to date', () => {
    expect(grossProfitPeriods('2026-03', 'ytd', '2026-12-25')).toEqual({
      current: { from: '2026-01-01', to: '2026-03-31' },
      previous: { from: '2025-01-01', to: '2025-03-31' },
    });
  });

  it('keeps the leap day of a finished February', () => {
    expect(
      grossProfitPeriods('2025-02', 'month', '2026-12-25').previous,
    ).toEqual({ from: '2024-02-01', to: '2024-02-29' });
  });

  it('compares a running 29 February with 28 February', () => {
    expect(
      grossProfitPeriods('2028-02', 'month', '2028-02-28').previous.to,
    ).toBe('2027-02-28');
  });
});
