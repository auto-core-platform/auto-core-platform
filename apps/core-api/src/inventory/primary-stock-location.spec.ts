import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { pickPrimaryStockLocation } from './primary-stock-location.js';

const stock = (id: string, onHand: number, reserved = 0) => ({
  location_id: id,
  quantity_on_hand: new Prisma.Decimal(onHand),
  quantity_reserved: new Prisma.Decimal(reserved),
  location: { code: `WH-${id}`, name: 'Standardplatz' },
});

describe('pickPrimaryStockLocation (AUT-2292)', () => {
  it('returns null without stock', () => {
    expect(pickPrimaryStockLocation([])).toBeNull();
  });

  it('picks the most available bin, ties by lowest location id', () => {
    const out = pickPrimaryStockLocation([
      stock('b', 5),
      stock('a', 5),
      stock('c', 1),
    ]);
    expect(out).toEqual({
      label: 'WH-a — Standardplatz',
      quantity: 5,
      more: 2,
    });
  });

  it('counts no further bin for a single bin', () => {
    expect(pickPrimaryStockLocation([stock('a', 3)])?.more).toBe(0);
  });

  it('restricts to the scope set', () => {
    const out = pickPrimaryStockLocation(
      [stock('tire', 26), stock('vie', 6)],
      new Set(['vie']),
    );
    expect(out).toEqual({
      label: 'WH-vie — Standardplatz',
      quantity: 6,
      more: 0,
    });
  });
});
