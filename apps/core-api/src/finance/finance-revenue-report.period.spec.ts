import { describe, expect, it } from 'vitest';
import { previousComparisonPeriod } from './finance-revenue-report.period.js';

describe('previousComparisonPeriod (AUT-2595)', () => {
  it.each([
    [
      'full 30-day month compares with the previous month',
      '2026-11-01',
      '2026-11-30',
      '2026-10-01',
      '2026-10-31',
    ],
    [
      'full month after a 31-day month',
      '2026-12-01',
      '2026-12-31',
      '2026-11-01',
      '2026-11-30',
    ],
    [
      'January compares with December of the year before',
      '2027-01-01',
      '2027-01-31',
      '2026-12-01',
      '2026-12-31',
    ],
    [
      'March compares with a 28-day February',
      '2026-03-01',
      '2026-03-31',
      '2026-02-01',
      '2026-02-28',
    ],
    [
      'two full months compare with the two months before',
      '2026-11-01',
      '2026-12-31',
      '2026-09-01',
      '2026-10-31',
    ],
    [
      'a part of a month keeps the equal-length period',
      '2026-11-01',
      '2026-11-15',
      '2026-10-17',
      '2026-10-31',
    ],
    [
      'a range not starting on day 1 keeps the equal-length period',
      '2026-11-02',
      '2026-11-30',
      '2026-10-04',
      '2026-11-01',
    ],
  ])('%s', (_label, from, to, expectedFrom, expectedTo) => {
    expect(previousComparisonPeriod(from, to)).toEqual({
      from: expectedFrom,
      to: expectedTo,
    });
  });
});
