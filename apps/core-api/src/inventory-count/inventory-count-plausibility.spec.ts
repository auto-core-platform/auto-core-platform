import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { isCountImplausible } from './inventory-count-plausibility.js';

const d = (value: string) => new Prisma.Decimal(value);
const entries = (...quantities: string[]) =>
  quantities.map((quantity) => ({ quantity: d(quantity) }));

describe('isCountImplausible', () => {
  it('flags 25 against 6 (+317 %)', () => {
    expect(isCountImplausible(d('6'), entries('25'))).toBe(true);
  });

  it('flags a count far below the expected quantity', () => {
    expect(isCountImplausible(d('20'), entries('2'))).toBe(true);
  });

  it('accepts a count within the tolerance', () => {
    expect(isCountImplausible(d('10'), entries('14'))).toBe(false);
    expect(isCountImplausible(d('10'), entries('10'))).toBe(false);
  });

  it('does not flag a deviation of one unit or less', () => {
    expect(isCountImplausible(d('1'), entries('2'))).toBe(false);
    expect(isCountImplausible(d('0'), entries('1'))).toBe(false);
  });

  it('flags a larger count against an empty bin', () => {
    expect(isCountImplausible(d('0'), entries('5'))).toBe(true);
  });

  it('is not flagged before the first entry', () => {
    expect(isCountImplausible(d('6'), [])).toBe(false);
  });

  it('treats the same quantity entered twice in a row as confirmed', () => {
    expect(isCountImplausible(d('6'), entries('25', '25'))).toBe(false);
  });

  it('flags again when the second entry differs and is still off', () => {
    expect(isCountImplausible(d('6'), entries('25', '30'))).toBe(true);
  });
});
