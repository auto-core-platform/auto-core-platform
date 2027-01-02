import { describe, expect, it } from 'vitest';
import { computeLoanerReturnCost } from './loaner-return-cost.helpers.js';

describe('computeLoanerReturnCost', () => {
  const base = {
    plannedFrom: new Date('2026-10-10T08:00:00.000Z'),
    plannedTo: new Date('2026-10-12T08:00:00.000Z'),
    handedOverAt: new Date('2026-10-10T09:00:00.000Z'),
    dailyRateCents: 3900,
  };

  it('bills the actual duration, not the planned one', () => {
    const cost = computeLoanerReturnCost({
      ...base,
      returnedAt: new Date('2026-10-13T09:00:00.000Z'),
    });
    expect(cost).toEqual({
      dailyRateCents: 3900,
      plannedDays: 2,
      actualDays: 3,
      lateDays: 1,
      suggestedCents: 3 * 3900,
    });
  });

  it('bills at least one day and no late days on an early return', () => {
    const cost = computeLoanerReturnCost({
      ...base,
      returnedAt: new Date('2026-10-10T10:00:00.000Z'),
    });
    expect(cost.actualDays).toBe(1);
    expect(cost.lateDays).toBe(0);
    expect(cost.suggestedCents).toBe(3900);
  });

  it('proposes 0 without a daily rate', () => {
    const cost = computeLoanerReturnCost({
      ...base,
      dailyRateCents: null,
      returnedAt: new Date('2026-10-12T08:00:00.000Z'),
    });
    expect(cost.suggestedCents).toBe(0);
  });
});
