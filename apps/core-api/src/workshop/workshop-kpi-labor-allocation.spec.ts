import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  splitByWeights,
  splitTaskHours,
} from './workshop-kpi-labor-allocation.js';

const dec = (value: string) => new Prisma.Decimal(value);
const split = (amount: string, weights: string[]) =>
  splitByWeights(dec(amount), weights.map(dec)).map((share) =>
    share.toString(),
  );

describe('splitByWeights', () => {
  it('gives the leftover cents to the largest remainders and keeps the sum', () => {
    expect(split('100.00', ['1', '1', '1'])).toEqual([
      '33.34',
      '33.33',
      '33.33',
    ]);
    expect(split('0.02', ['1', '1', '1'])).toEqual(['0.01', '0.01', '0']);
  });

  it('mirrors negative amounts so a credit nets every share to zero', () => {
    expect(split('-100.00', ['1', '1', '1'])).toEqual([
      '-33.34',
      '-33.33',
      '-33.33',
    ]);
  });

  it('keeps a sub-cent amount whole', () => {
    const shares = split('10.005', ['1', '1']);
    expect(dec(shares[0]).plus(shares[1]).toString()).toBe('10.005');
  });

  it('returns no shares without weights', () => {
    expect(split('10.00', [])).toEqual([]);
  });
});

describe('splitTaskHours', () => {
  const entry = (employeeId: string, minutes: number | null) => ({
    employee_id: employeeId,
    started_at: new Date(0),
    ended_at: minutes === null ? null : new Date(minutes * 60_000),
  });
  const hours = (
    entries: ReturnType<typeof entry>[],
    assigned: string | null,
  ) =>
    splitTaskHours(dec('4'), entries, assigned, (id) => id !== 'office').map(
      ([id, value]) => [id, value.toString()],
    );

  it('adds up several entries of one mechanic', () => {
    expect(
      hours([entry('a', 90), entry('a', 90), entry('b', 60)], 'b'),
    ).toEqual([
      ['a', '3'],
      ['b', '1'],
    ]);
  });

  it('ignores running, empty and non-mechanic entries and falls back to the assignee', () => {
    expect(
      hours([entry('a', null), entry('a', 0), entry('office', 60)], 'b'),
    ).toEqual([['b', '4']]);
  });

  it('returns nothing without clocked time and assignee', () => {
    expect(hours([], null)).toEqual([]);
    expect(hours([], 'office')).toEqual([]);
  });
});
