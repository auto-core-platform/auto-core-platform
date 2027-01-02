import { describe, expect, it } from 'vitest';
import {
  balanceYearLots,
  consumeOldestFirst,
  isExpiringSoon,
  leaveExpiryDate,
  spreadNewestFirst,
} from './hr-leave-lots.js';

const lot = (originYear: number, minutes: number) => ({ originYear, minutes });

describe('leave lots (AUT-3093)', () => {
  it('uses up the oldest leave first', () => {
    expect(consumeOldestFirst([lot(2027, 100), lot(2026, 50)], 80)).toEqual([
      lot(2027, 70),
    ]);
    expect(consumeOldestFirst([lot(2026, 50)], 80)).toEqual([]);
  });

  it('spreads a carried value over the newest lots, the excess on the source year', () => {
    const open = [lot(2025, 50), lot(2026, 100)];
    expect(spreadNewestFirst(open, 120, 2026)).toEqual([
      lot(2025, 20),
      lot(2026, 100),
    ]);
    expect(spreadNewestFirst(open, 200, 2026)).toEqual([
      lot(2025, 50),
      lot(2026, 150),
    ]);
  });

  it('books a hand-entered carryover on the previous year and takes strikes off their year', () => {
    const base = { year: 2027, allowanceMinutes: 1000 };
    expect(
      balanceYearLots({
        ...base,
        carryoverMinutes: 300,
        storedLots: [],
        struck: [],
      }),
    ).toEqual([lot(2026, 300), lot(2027, 1000)]);
    expect(
      balanceYearLots({
        ...base,
        carryoverMinutes: 200,
        storedLots: [lot(2025, 100), lot(2026, 200)],
        struck: [lot(2025, 100)],
      }),
    ).toEqual([lot(2026, 200), lot(2027, 1000)]);
  });

  it('keeps the carried lots equal to the carryover when a strike exceeds its lot', () => {
    expect(
      balanceYearLots({
        year: 2027,
        allowanceMinutes: 1000,
        carryoverMinutes: 300,
        storedLots: [lot(2026, 300)],
        struck: [lot(2025, 100)],
      }),
    ).toEqual([lot(2026, 300), lot(2027, 1000)]);
  });

  it('dates the expiry by leave law', () => {
    expect(leaveExpiryDate(2026, 'AT')).toBe('2028-12-31');
    expect(leaveExpiryDate(2026, 'DE')).toBe('2027-03-31');
  });

  it.each([
    ['2028-12-31', '2028-06-29', false],
    ['2028-12-31', '2028-06-30', true],
    ['2027-03-31', '2026-09-29', false],
    ['2027-03-31', '2026-09-30', true],
    ['2027-03-31', '2027-05-01', true],
  ])('marks %s from six months before (today %s)', (expiry, today, marked) => {
    expect(isExpiringSoon(expiry, today)).toBe(marked);
  });
});
