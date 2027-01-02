import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { openPickQuantity, planPickAllocation } from './sales-pick.helpers.js';

const D = (value: string) => new Prisma.Decimal(value);
const bin = (locationId: string, code: string, free: string) => ({
  locationId,
  code,
  free: D(free),
});

describe('planPickAllocation', () => {
  it('takes the preferred bin first, then the biggest free bins by code', () => {
    const plan = planPickAllocation(
      [bin('a', 'A', '1'), bin('b', 'B', '5'), bin('c', 'C', '5')],
      D('7'),
      ['a'],
    );
    expect(plan?.map((p) => [p.locationId, p.quantity.toString()])).toEqual([
      ['a', '1'],
      ['b', '5'],
      ['c', '1'],
    ]);
  });

  it('skips bins without free stock and fails when the stock is short', () => {
    expect(
      planPickAllocation([bin('a', 'A', '0'), bin('b', 'B', '2')], D('3'), []),
    ).toBeNull();
    expect(
      planPickAllocation([bin('a', 'A', '0'), bin('b', 'B', '3')], D('3'), [
        null,
      ])?.map((p) => p.locationId),
    ).toEqual(['b']);
  });
});

describe('openPickQuantity', () => {
  it('subtracts released and consumed quantity', () => {
    expect(
      openPickQuantity({
        quantity: D('5'),
        released_quantity: D('2'),
        consumed_quantity: D('1'),
      }).toString(),
    ).toBe('2');
  });
});
