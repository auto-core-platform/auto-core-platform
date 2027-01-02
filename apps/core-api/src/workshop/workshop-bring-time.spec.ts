import { describe, expect, it } from 'vitest';
import {
  assertBringAtAllowed,
  bringAtShiftedWith,
  effectiveBringAt,
  ruleBringAt,
  type BringCalendar,
} from './workshop-bring-time.js';

const calendar: BringCalendar = {
  timeZone: 'Europe/Vienna',
  holidays: [],
  openingHours: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
    weekday,
    is_closed: weekday > 5,
    open_time: '08:00',
    close_time: '17:00',
    break_start: null,
    break_end: null,
  })),
};

// Vienna is UTC+1 in January; 2027-01-11 is a Monday.
const at = (iso: string) => new Date(iso);
const monday11 = at('2027-01-11T10:00:00.000Z');

const rule = (overrides: Partial<Parameters<typeof ruleBringAt>[0]> = {}) =>
  ruleBringAt({
    start: monday11,
    defaultTime: '09:00',
    customerWaits: false,
    calendar,
    now: at('2027-01-01T00:00:00.000Z'),
    ...overrides,
  });

describe('workshop bring time rules (AUT-4622)', () => {
  it('uses the site default for work that starts later that day', () => {
    expect(rule()).toEqual(at('2027-01-11T08:00:00.000Z'));
  });

  it.each([
    ['no default', { defaultTime: null }],
    ['a waiting customer', { customerWaits: true }],
    ['work before the default', { start: at('2027-01-11T07:30:00.000Z') }],
    ['a closed day', { start: at('2027-01-10T10:00:00.000Z') }],
  ])('keeps the start of the work for %s', (_label, overrides) => {
    expect(rule(overrides)).toBeNull();
  });

  it('keeps the start of the work once the default of that day has passed', () => {
    // 10:00 in Vienna, work at 11:00, default 09:00.
    expect(rule({ now: at('2027-01-11T09:00:00.000Z') })).toBeNull();
  });

  it('never proposes a time before the workshop opens', () => {
    expect(rule({ defaultTime: '06:00' })).toEqual(
      at('2027-01-11T07:00:00.000Z'),
    );
  });

  it('takes a closed day only as a key drop', () => {
    const sunday = {
      bringAt: at('2027-01-10T17:00:00.000Z'),
      start: monday11,
      calendar,
    };
    expect(() => assertBringAtAllowed({ ...sunday, keyDrop: false })).toThrow(
      'WORKSHOP_BRING_OUTSIDE_HOURS',
    );
    expect(() =>
      assertBringAtAllowed({ ...sunday, keyDrop: true }),
    ).not.toThrow();
  });

  it('ignores a stored bring time that is after the start of the work', () => {
    const late = at('2027-01-11T11:00:00.000Z');
    expect(
      effectiveBringAt({ bring_at: late, scheduled_start_at: monday11 }),
    ).toBe(monday11);
  });

  it('moves a typed time with the work: same clock time, across summer time', () => {
    expect(
      bringAtShiftedWith({
        bringAt: at('2027-01-10T17:00:00.000Z'),
        from: monday11,
        to: at('2027-04-12T09:00:00.000Z'),
        timeZone: calendar.timeZone,
      }),
    ).toEqual(at('2027-04-11T16:00:00.000Z'));
  });
});
