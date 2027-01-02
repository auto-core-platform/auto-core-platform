import { describe, expect, it } from 'vitest';
import { lowestTreadMm } from './tyre-receipt.min-tread.js';

describe('lowestTreadMm', () => {
  const d = (value: string) => ({ toString: () => value });

  it('uses the minimum of the measured points, never the mean', () => {
    expect(
      lowestTreadMm({
        tread_inner_mm: d('4.50'),
        tread_middle_mm: d('3.00'),
        tread_outer_mm: d('2.20'),
      }),
    ).toBe(2.2);
  });

  it('falls back to the single middle value', () => {
    expect(
      lowestTreadMm({
        tread_inner_mm: null,
        tread_middle_mm: d('3.50'),
        tread_outer_mm: null,
      }),
    ).toBe(3.5);
  });
});
