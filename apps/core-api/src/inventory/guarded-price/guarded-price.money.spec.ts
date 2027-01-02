import { describe, expect, it } from 'vitest';
import {
  MAX_TARGET_MINOR,
  retailMajorToMinorUnits,
} from './guarded-price.money.js';

describe('guarded price amounts (AUT-2495)', () => {
  it('accepts a target price up to 9.999.999,99, the cap of REST create/update and import', () => {
    expect(retailMajorToMinorUnits(9_999_999.99, MAX_TARGET_MINOR)).toBe(
      999_999_999n,
    );
  });

  it.each([10_000_000, 99_999_999.99])(
    'rejects a target price of %s above the cap',
    (price) => {
      expect(() => retailMajorToMinorUnits(price, MAX_TARGET_MINOR)).toThrow();
    },
  );

  it('still reads a price an item already holds up to the column limit', () => {
    expect(retailMajorToMinorUnits(99_999_999.99)).toBe(9_999_999_999n);
  });
});
