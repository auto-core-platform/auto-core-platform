import { describe, expect, it } from 'vitest';
import { dueBucket, isPlausibleDueDay, siteClock } from './staff-task.time.js';

describe('siteClock', () => {
  it('reads day and time in the time zone of the site, across the UTC midnight', () => {
    expect(
      siteClock('Europe/Vienna', new Date('2026-01-10T23:30:00Z')),
    ).toEqual({ day: '2026-01-11', time: '00:30' });
  });
});

describe('dueBucket', () => {
  const now = { day: '2026-03-10', time: '14:00' };

  it.each([
    ['2026-03-09', null, 'OVERDUE'],
    ['2026-03-10', null, 'TODAY'],
    ['2026-03-10', '13:59', 'OVERDUE'],
    ['2026-03-10', '14:00', 'TODAY'],
    ['2026-03-11', '08:00', 'LATER'],
  ])('%s %s is %s', (day, time, bucket) => {
    expect(dueBucket({ day, time }, now)).toBe(bucket);
  });
});

describe('isPlausibleDueDay', () => {
  it('accepts today up to a year ahead and rejects the past and non-days', () => {
    expect(isPlausibleDueDay('2026-03-10', '2026-03-10')).toBe(true);
    expect(isPlausibleDueDay('2027-03-11', '2026-03-10')).toBe(true);
    expect(isPlausibleDueDay('2027-03-12', '2026-03-10')).toBe(false);
    expect(isPlausibleDueDay('2026-03-09', '2026-03-10')).toBe(false);
    expect(isPlausibleDueDay('2026-02-30', '2026-01-01')).toBe(false);
  });
});
