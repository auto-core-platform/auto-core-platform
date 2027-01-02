import { describe, expect, it } from 'vitest';
import {
  assertLoanerHandOverEndGiven,
  assertLongLoanerPeriodConfirmed,
} from './loaner-period.rules.js';

const day = (n: number) => new Date(Date.UTC(2026, 0, n));
const period = (days: number) => ({ from: day(1), to: day(1 + days) });

describe('loaner period rules (AUT-4002)', () => {
  it('asks for a confirmation only above 14 days and only when the loan gets longer', () => {
    expect(() =>
      assertLongLoanerPeriodConfirmed(period(14), null, undefined),
    ).not.toThrow();
    expect(() =>
      assertLongLoanerPeriodConfirmed(period(15), null, undefined),
    ).toThrow('unusually long');
    expect(() =>
      assertLongLoanerPeriodConfirmed(period(15), null, true),
    ).not.toThrow();
    expect(() =>
      assertLongLoanerPeriodConfirmed(period(20), period(30), undefined),
    ).not.toThrow();
  });

  it('requires a new end from the planned end on', () => {
    expect(() =>
      assertLoanerHandOverEndGiven(day(2), day(2), undefined),
    ).toThrow('new planned end is required');
    expect(() =>
      assertLoanerHandOverEndGiven(day(1), day(2), undefined),
    ).not.toThrow();
    expect(() =>
      assertLoanerHandOverEndGiven(day(3), day(2), day(4)),
    ).not.toThrow();
  });
});
