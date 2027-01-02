import { describe, expect, it } from 'vitest';
import { isEarlyLoanerHandover } from './loaner-early-handover.helpers.js';

describe('isEarlyLoanerHandover', () => {
  const now = new Date('2030-01-10T08:00:00.000Z');
  const at = (hours: number) => new Date(now.getTime() + hours * 3_600_000);

  it('is early when the start is more than 2 h ahead', () => {
    expect(isEarlyLoanerHandover(at(2.5), now)).toBe(true);
    expect(isEarlyLoanerHandover(at(24), now)).toBe(true);
  });

  it('is not early within 2 h, at the threshold, or after the start', () => {
    expect(isEarlyLoanerHandover(at(2), now)).toBe(false);
    expect(isEarlyLoanerHandover(at(0), now)).toBe(false);
    expect(isEarlyLoanerHandover(at(-5), now)).toBe(false);
  });
});
