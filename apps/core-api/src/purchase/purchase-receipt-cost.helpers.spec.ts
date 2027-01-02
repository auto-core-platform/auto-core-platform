import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  deliveryUnitCost,
  partsUnitCost,
  stagedToteCost,
  unstagedToteCost,
} from './purchase-receipt-cost.helpers.js';

const d = (value: number) => new Prisma.Decimal(value);

describe('purchase receipt cost helpers (AUT-3291)', () => {
  it('takes the delivery price, else the order price', () => {
    expect(deliveryUnitCost(d(10), 12.5)?.toNumber()).toBe(12.5);
    expect(deliveryUnitCost(d(10), 0)?.toNumber()).toBe(0);
    expect(deliveryUnitCost(d(10), undefined)?.toNumber()).toBe(10);
    expect(deliveryUnitCost(null, undefined)).toBeNull();
  });

  it('averages the tote cost over held and arriving units, and back', () => {
    const averaged = stagedToteCost(
      { quantity: d(4), cost: d(10) },
      d(6),
      d(12),
    );
    expect(averaged.toNumber()).toBe(11.2);
    expect(
      unstagedToteCost(
        { quantity: d(10), cost: averaged },
        d(6),
        d(12),
      )?.toNumber(),
    ).toBe(10);
  });

  it('takes the arriving price for an emptied tote', () => {
    expect(
      stagedToteCost({ quantity: d(0), cost: d(10) }, d(2), d(12)).toNumber(),
    ).toBe(12);
  });

  it('leaves the tote cost when nothing changes or a price is unknown', () => {
    const staged = { quantity: d(10), cost: d(10) };
    expect(unstagedToteCost(staged, d(6), d(10))).toBeNull();
    expect(unstagedToteCost(staged, d(6), null)).toBeNull();
    expect(unstagedToteCost(staged, d(10), d(12))).toBeNull();
    expect(
      unstagedToteCost({ quantity: d(10), cost: null }, d(6), d(12)),
    ).toBeNull();
  });

  it('averages the cost of reversed scanner parts', () => {
    const part = (quantity: number, unitCost: number | null) => ({
      quantity: d(quantity),
      receipt: { unitCost: unitCost === null ? null : d(unitCost) },
    });
    expect(partsUnitCost([part(1, 10), part(3, 14)])?.toNumber()).toBe(13);
    expect(partsUnitCost([part(1, 10), part(1, null)])).toBeNull();
    expect(partsUnitCost([])).toBeNull();
  });
});
