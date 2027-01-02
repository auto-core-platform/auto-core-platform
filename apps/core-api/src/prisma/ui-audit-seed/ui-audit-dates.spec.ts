import { describe, expect, it } from 'vitest';
import {
  overdueInvoiceDate,
  seedPunchInstant,
  upcomingSlotDay,
  viennaDate,
  viennaDateTime,
  viennaDay,
  weekdayRange,
} from './ui-audit-dates.js';

describe('ui-audit-dates', () => {
  // 2026-12-05 23:30 UTC is already 2026-12-06 in Vienna (UTC+1 in winter).
  const lateEvening = new Date('2026-12-05T23:30:00.000Z');
  // 2026-07-01 10:00 UTC, Vienna is UTC+2 in summer.
  const summer = new Date('2026-07-01T10:00:00.000Z');

  it('returns the Vienna calendar day relative to now as YYYY-MM-DD', () => {
    expect(viennaDate(0, lateEvening)).toBe('2026-12-06');
    expect(viennaDate(-1, lateEvening)).toBe('2026-12-05');
    expect(viennaDate(30, lateEvening)).toBe('2027-01-05');
  });

  it('returns the UTC instant of a Vienna wall-clock time, honouring DST', () => {
    expect(viennaDateTime(0, 8, 0, lateEvening).toISOString()).toBe(
      '2026-12-06T07:00:00.000Z',
    );
    expect(viennaDateTime(1, 14, 30, summer).toISOString()).toBe(
      '2026-07-02T12:30:00.000Z',
    );
  });

  it('dates an overdue invoice so that date + payment term lies in the past', () => {
    // Today 2026-12-06 Vienna, 14 days term, 14 days overdue: invoice date 2026-11-08.
    expect(overdueInvoiceDate(14, 14, lateEvening).toISOString()).toBe(
      '2026-11-08T12:00:00.000Z',
    );
    // The due date (invoice date + 14) is exactly 14 days before today, across a month change.
    expect(overdueInvoiceDate(30, 14, lateEvening).toISOString()).toBe(
      '2026-10-23T12:00:00.000Z',
    );
  });

  describe('seedPunchInstant', () => {
    // Vienna is UTC+1 on 2026-12-06.
    const at0100 = new Date('2026-12-06T00:00:00.000Z');
    const at0203 = new Date('2026-12-06T01:03:00.000Z');
    const at1000 = new Date('2026-12-06T09:00:00.000Z');

    it('omits today punches at 01:00 Vienna time instead of seeding the future', () => {
      expect(seedPunchInstant(0, 7, 30, at0100)).toBeNull();
    });

    it('pulls today punches back to now - 2h when 07:xx is not reached yet', () => {
      const instant = seedPunchInstant(
        0,
        7,
        30,
        new Date('2026-12-06T07:00:00.000Z'),
      );
      expect(instant?.toISOString()).toBe('2026-12-06T05:00:00.000Z');
    });

    it('omits the punch when now - 2h would fall before 00:05 today', () => {
      expect(seedPunchInstant(0, 7, 0, at0203)).toBeNull();
    });

    it('keeps the planned 07:30 time at 10:00 Vienna time', () => {
      expect(seedPunchInstant(0, 7, 30, at1000)?.toISOString()).toBe(
        '2026-12-06T06:30:00.000Z',
      );
    });

    it('keeps past days untouched and never returns an instant after now', () => {
      expect(seedPunchInstant(-1, 7, 0, at0100)?.toISOString()).toBe(
        '2026-12-05T06:00:00.000Z',
      );
      for (let h = 0; h < 24; h += 1) {
        const now = new Date(Date.UTC(2026, 11, 6, h, 17));
        const instant = seedPunchInstant(0, 7, 50, now);
        if (instant)
          expect(instant.getTime()).toBeLessThanOrEqual(now.getTime());
      }
    });
  });

  describe('upcomingSlotDay (AUT-2274)', () => {
    // Wednesday 2026-12-09, Vienna is UTC+1.
    const wedMorning = new Date('2026-12-09T05:00:00.000Z'); // 06:00 Vienna
    const wedAfternoon = new Date('2026-12-09T13:15:00.000Z'); // 14:15 Vienna
    const wedNight = new Date('2026-12-09T22:59:00.000Z'); // 23:59 Vienna
    const friEvening = new Date('2026-12-11T22:30:00.000Z'); // Fri 23:30 Vienna

    it('keeps today while the slot is still ahead', () => {
      expect(upcomingSlotDay(14, wedMorning)).toBe(0);
    });

    it.each([
      { label: 'Wed 14:15', now: wedAfternoon, expected: 1 },
      { label: 'Wed 23:59', now: wedNight, expected: 1 },
      { label: 'Fri 23:30 to Monday', now: friEvening, expected: 3 },
    ])(
      'moves a passed slot to the next weekday ($label)',
      ({ now, expected }) => {
        expect(upcomingSlotDay(14, now)).toBe(expected);
      },
    );

    it('never yields a start in the past, at any time of day', () => {
      for (let minutes = 0; minutes < 24 * 60; minutes += 15) {
        const now = new Date(Date.UTC(2026, 11, 8, 23, minutes));
        const start = viennaDateTime(upcomingSlotDay(14, now), 14, 0, now);
        expect(start.getTime()).toBeGreaterThan(now.getTime());
      }
    });
  });

  describe('weekdayRange (AUT-2273)', () => {
    // Wednesday 2026-12-09 and Thursday 2026-12-10, 06:00 Vienna.
    const wed = new Date('2026-12-09T05:00:00.000Z');
    const thu = new Date('2026-12-10T05:00:00.000Z');

    it.each([
      {
        label: 'past range from a Wednesday',
        start: -21,
        days: 3,
        now: wed,
        expected: { from: -21, to: -19 },
      },
      {
        label: 'five weekdays over a weekend',
        start: 14,
        days: 5,
        now: wed,
        expected: { from: 14, to: 20 },
      },
      {
        label: 'start on Friday spans the weekend',
        start: 30,
        days: 3,
        now: wed,
        expected: { from: 30, to: 34 },
      },
      {
        label: 'start on Saturday moves to Monday',
        start: 30,
        days: 3,
        now: thu,
        expected: { from: 32, to: 34 },
      },
    ])('$label', ({ start, days, now, expected }) => {
      expect(weekdayRange(start, days, now)).toEqual(expected);
    });

    it('starts and ends on a weekday for every weekday the seed runs on', () => {
      for (let runDay = 0; runDay < 7; runDay += 1) {
        const now = new Date(Date.UTC(2026, 11, 7 + runDay, 5));
        const { from, to } = weekdayRange(30, 3, now);
        for (const offset of [from, to]) {
          expect([0, 6]).not.toContain(viennaDay(offset, now).getUTCDay());
        }
      }
    });
  });
});
