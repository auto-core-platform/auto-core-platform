import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';

import Decimal = Prisma.Decimal;
import { summarizePostingValues } from './inventory-count-posting-summary.js';

const row = (lineId: string, itemId: string, difference: number) => ({
  lineId,
  itemId,
  locationId: 'loc',
  difference: new Decimal(difference),
});

describe('summarizePostingValues', () => {
  const costs = new Map([
    ['a', new Decimal(10)],
    ['b', new Decimal(2)],
  ]);
  const unitCostOf = (id: string) => costs.get(id);

  it('keeps surplus and shortage apart instead of netting them', () => {
    const summary = summarizePostingValues(
      [row('l1', 'a', 80), row('l2', 'a', -80)],
      unitCostOf,
    );
    expect(summary.totalValue.toString()).toBe('0');
    expect(summary.surplusCount).toBe(1);
    expect(summary.surplusValue.toString()).toBe('800');
    expect(summary.shortageCount).toBe(1);
    expect(summary.shortageValue.toString()).toBe('-800');
  });

  it('ranks the top deviations by absolute value and caps them at five', () => {
    const rows = [1, -7, 3, 2, -5, 4, 6].map((d, i) => row(`l${i}`, 'b', d));
    const summary = summarizePostingValues(rows, unitCostOf);
    expect(summary.topDeviations.map((r) => r.lineId)).toEqual([
      'l1',
      'l6',
      'l4',
      'l5',
      'l2',
    ]);
    expect(summary.topDeviations[0].value.toString()).toBe('-14');
  });

  it('values a line without cost at zero and returns empty sums for no rows', () => {
    expect(
      summarizePostingValues([row('l1', 'x', 3)], unitCostOf).totalValue.toString(),
    ).toBe('0');
    const empty = summarizePostingValues([], unitCostOf);
    expect(empty.surplusCount + empty.shortageCount).toBe(0);
    expect(empty.topDeviations).toEqual([]);
  });
});
