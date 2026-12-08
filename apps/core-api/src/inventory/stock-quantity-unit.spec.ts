import { assertQuantityMatchesUnit } from './stock-quantity-unit.js';

describe('stock-quantity-unit', () => {
  it.each(['pcs', 'PCS', 'Stk.', 'Stück', undefined, null])(
    'treats %s as a whole-number unit',
    (unit) => {
      expect(() => assertQuantityMatchesUnit(unit, 0.5)).toThrow();
    },
  );

  it.each(['l', 'm', 'kg'])('allows decimals for %s', (unit) => {
    expect(() => assertQuantityMatchesUnit(unit, 0.5)).not.toThrow();
  });

  it('accepts whole numbers and rejects fractions for pieces', () => {
    expect(() => assertQuantityMatchesUnit('pcs', 5)).not.toThrow();
    expect(() => assertQuantityMatchesUnit('pcs', -2)).not.toThrow();
    expect(() => assertQuantityMatchesUnit('pcs', 0.5)).toThrow();
    expect(() => assertQuantityMatchesUnit('pcs', '17.5')).toThrow();
  });
});
