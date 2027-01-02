import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { planLineBins } from './workshop-pick-bin-plan.helpers.js';

const d = (value: number) => new Prisma.Decimal(value);
const free = (entries: Record<string, number>) =>
  new Map(Object.entries(entries).map(([id, value]) => [id, d(value)]));
const view = (bins: ReturnType<typeof planLineBins>) =>
  bins.map((bin) => [
    bin.locationId,
    bin.planned.toString(),
    bin.available.toString(),
  ]);

describe('planLineBins (AUT-4086)', () => {
  it('splits the quantity over the bins in order and keeps the other bins selectable', () => {
    const stock = free({ 'bin-3': 1, 'bin-12': 1, 'bin-20': 4 });

    expect(view(planLineBins([], stock, d(2)))).toEqual([
      ['bin-3', '1', '1'],
      ['bin-12', '1', '1'],
      ['bin-20', '0', '4'],
    ]);
  });

  it('takes the open reservation first and counts it as available in its bin', () => {
    const stock = free({ 'bin-3': 2 });

    expect(
      view(
        planLineBins([{ locationId: 'bin-12', quantity: d(1) }], stock, d(2)),
      ),
    ).toEqual([
      ['bin-12', '1', '1'],
      ['bin-3', '1', '2'],
    ]);
  });

  it('leaves a second line of the article only what the first one did not take', () => {
    const stock = free({ 'bin-3': 1, 'bin-12': 2 });

    planLineBins([], stock, d(2));

    expect(view(planLineBins([], stock, d(1)))).toEqual([['bin-12', '1', '1']]);
  });

  it('lists no bin without stock', () => {
    expect(planLineBins([], free({}), d(2))).toEqual([]);
  });
});
