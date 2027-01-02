import { describe, expect, it } from 'vitest';
import { calendarDateInTimeZone } from '../../sales/helpers/invoice-number.helpers.js';
import { dueDayBounds, viennaMidnightUtc } from './receivables-items.js';

const viennaDay = (instant: Date) =>
  calendarDateInTimeZone(instant, 'Europe/Vienna');

describe('viennaMidnightUtc', () => {
  it.each([
    ['2026-01-15', '2026-01-14T23:00:00.000Z'],
    ['2026-07-15', '2026-07-14T22:00:00.000Z'],
    ['2026-03-29', '2026-03-28T23:00:00.000Z'],
    ['2026-03-30', '2026-03-29T22:00:00.000Z'],
    ['2026-10-25', '2026-10-24T22:00:00.000Z'],
    ['2026-10-26', '2026-10-25T23:00:00.000Z'],
  ])('maps %s to its Vienna midnight %s', (day, instant) => {
    const midnight = viennaMidnightUtc(day);
    expect(midnight.toISOString()).toBe(instant);
    expect(viennaDay(midnight)).toBe(day);
    expect(viennaDay(new Date(midnight.getTime() - 1))).not.toBe(day);
  });
});

describe('dueDayBounds', () => {
  const today = '2026-12-06';

  it('is open without due filters', () => {
    expect(dueDayBounds({}, today)).toEqual({ from: null, to: null });
  });

  it('intersects dueFrom/dueTo, the bucket range and overdueOnly', () => {
    expect(
      dueDayBounds(
        {
          dueFrom: '2026-10-01',
          dueTo: '2026-12-31',
          bucket: 'DAYS_1_30',
          overdueOnly: true,
        },
        today,
      ),
    ).toEqual({ from: '2026-11-06', to: '2026-12-05' });
  });

  it('ends overdueOnly the day before the reference day', () => {
    expect(dueDayBounds({ overdueOnly: true }, today)).toEqual({
      from: null,
      to: '2026-12-05',
    });
  });
});
