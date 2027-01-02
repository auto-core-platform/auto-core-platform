import { describe, expect, it } from 'vitest';
import {
  addDays,
  bucketDueDayRange,
  bucketForDaysOverdue,
  daysOverdue,
  viennaToday,
} from './receivables-bucket.js';

describe('receivables bucket logic', () => {
  it.each([
    [-5, 'NOT_DUE'],
    [0, 'NOT_DUE'],
    [1, 'DAYS_1_30'],
    [30, 'DAYS_1_30'],
    [31, 'DAYS_31_60'],
    [60, 'DAYS_31_60'],
    [61, 'DAYS_61_90'],
    [90, 'DAYS_61_90'],
    [91, 'DAYS_91_PLUS'],
  ])('%i days overdue is bucket %s', (days, bucket) => {
    expect(bucketForDaysOverdue(days)).toBe(bucket);
  });

  it('never reports negative days overdue and counts calendar days', () => {
    expect(daysOverdue('2026-12-10', '2026-12-05')).toBe(0);
    expect(daysOverdue('2026-12-05', '2026-12-05')).toBe(0);
    expect(daysOverdue('2026-11-04', '2026-12-05')).toBe(31);
    expect(daysOverdue('2026-03-01', '2026-04-01')).toBe(31);
  });

  it('uses the Vienna calendar day, not UTC, across the midnight boundary', () => {
    expect(viennaToday(new Date('2026-12-05T22:59:59.000Z'))).toBe(
      '2026-12-05',
    );
    expect(viennaToday(new Date('2026-12-05T23:00:00.000Z'))).toBe(
      '2026-12-06',
    );
    expect(viennaToday(new Date('2026-07-05T21:59:59.000Z'))).toBe(
      '2026-07-05',
    );
    expect(viennaToday(new Date('2026-07-05T22:00:00.000Z'))).toBe(
      '2026-07-06',
    );
  });

  it('keeps the SQL due-day ranges consistent with the bucket function', () => {
    const today = '2026-12-05';
    for (const days of [0, 1, 30, 31, 60, 61, 90, 91, 400]) {
      const due = addDays(today, -days);
      const bucket = bucketForDaysOverdue(daysOverdue(due, today));
      const { from, to } = bucketDueDayRange(bucket, today);
      expect(from === null || due >= from).toBe(true);
      expect(to === null || due <= to).toBe(true);
    }
  });
});
