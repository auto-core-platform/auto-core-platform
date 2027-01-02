import { describe, expect, it } from 'vitest';
import { resolvePickingDates } from './picking-window.js';

const hours = (closedWeekdays: number[]) =>
  [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
    weekday,
    is_closed: closedWeekdays.includes(weekday),
  }));
const WEEKEND = hours([6, 7]);
const holiday = (observed: string) => ({
  observed_on: new Date(`${observed}T00:00:00.000Z`),
  repeats_annually: false,
  is_closed: true,
});

describe('picking dates (AUT-2441)', () => {
  it('Friday: the next working day is Monday', () => {
    expect(
      resolvePickingDates({
        now: new Date('2026-12-11T10:00:00Z'),
        timeZone: 'Europe/Vienna',
        calendar: { openingHours: WEEKEND, holidays: [] },
      }),
    ).toEqual({ today: '2026-12-11', next: '2026-12-14' });
  });

  it('Friday with a closed Monday holiday: the next working day is Tuesday', () => {
    expect(
      resolvePickingDates({
        now: new Date('2026-12-11T10:00:00Z'),
        timeZone: 'Europe/Vienna',
        calendar: {
          openingHours: WEEKEND,
          holidays: [holiday('2026-12-14')],
        },
      }),
    ).toEqual({ today: '2026-12-11', next: '2026-12-15' });
  });

  it('takes today from the site time zone across the UTC midnight', () => {
    expect(
      resolvePickingDates({
        now: new Date('2026-12-10T23:30:00Z'),
        timeZone: 'Europe/Vienna',
        calendar: { openingHours: WEEKEND, holidays: [] },
      }),
    ).toEqual({ today: '2026-12-11', next: '2026-12-14' });
  });

  it('has no next day when the shop is never open', () => {
    expect(
      resolvePickingDates({
        now: new Date('2026-12-11T10:00:00Z'),
        timeZone: 'Europe/Vienna',
        calendar: { openingHours: hours([1, 2, 3, 4, 5, 6, 7]), holidays: [] },
      }).next,
    ).toBeNull();
  });
});
