import { describe, expect, it } from 'vitest';
import { isFractionalUnit } from './workshop-pick-units.js';

describe('isFractionalUnit', () => {
  it.each(['l', 'L', ' m ', 'kg'])('allows fractions for %s', (unit) => {
    expect(isFractionalUnit(unit)).toBe(true);
  });

  it.each(['pcs', 'set', 'ml', 'banane', '', null, undefined])(
    'requires whole quantities for %s',
    (unit) => {
      expect(isFractionalUnit(unit)).toBe(false);
    },
  );
});
