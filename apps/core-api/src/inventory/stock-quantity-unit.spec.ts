import { describe, expect, it } from 'vitest';
import { assertStockQuantityValid } from './stock-quantity-unit.js';

const NOT_WHOLE = {
  response: expect.objectContaining({ code: 'STOCK_QUANTITY_NOT_WHOLE' }),
};

describe('stock-quantity-unit', () => {
  it.each(['pcs', 'PCS', 'Stk.', 'Stück', 'Stck', 'ea', undefined, null])(
    'treats %s as a whole-number unit',
    (unit) => {
      expect(() =>
        assertStockQuantityValid({ unit: unit, quantity: 0.5 }),
      ).toThrow(expect.objectContaining(NOT_WHOLE));
    },
  );

  it.each(['set', 'SET'])('treats %s (Satz) as a whole-number unit', (unit) => {
    expect(() => assertStockQuantityValid({ unit, quantity: 0.5 })).toThrow(
      expect.objectContaining(NOT_WHOLE),
    );
  });

  it.each(['l', 'm', 'kg'])('allows decimals for %s', (unit) => {
    expect(() =>
      assertStockQuantityValid({ unit: unit, quantity: 0.5 }),
    ).not.toThrow();
  });

  it.each([5, -2, '3'])('accepts whole piece quantity %s', (quantity) => {
    expect(() =>
      assertStockQuantityValid({ unit: 'pcs', quantity: quantity }),
    ).not.toThrow();
  });

  it.each([0.5, '17.5'])('rejects fractional piece quantity %s', (quantity) => {
    expect(() =>
      assertStockQuantityValid({ unit: 'pcs', quantity: quantity }),
    ).toThrow(expect.objectContaining(NOT_WHOLE));
  });
});
