import { describe, expect, it } from '@jest/globals';
import { vatMayBelongToOldMonth } from './collective-invoice-vat-month.js';

describe('VAT of an old month (AUT-4537)', () => {
  it.each([
    ['AT', '2026-12', '2027-01', false],
    ['AT', '2026-12', '2027-02', true],
    ['AT', '2026-12', '2026-12', false],
    ['DE', '2026-12', '2027-01', true],
    ['DE', '2026-12', '2027-02', true],
    ['DE', '2026-12', '2026-12', false],
  ] as const)('%s: %s billed in %s is %s', (country, billed, issued, old) => {
    expect(vatMayBelongToOldMonth(country, billed, issued)).toBe(old);
  });
});
