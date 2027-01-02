import { describe, expect, it } from 'vitest';
import { UnprocessableEntityException } from '@nestjs/common';
import { resolvePrepareTargetDate } from '../../tyre-storage/tyre-prepare-target-date.js';
import {
  addWorkingDays,
  isWorkingDay,
  type CalendarOpeningHour,
  type WorkingDayCalendar,
} from './working-days.js';

function hours(satClosed: boolean, allClosed = false): CalendarOpeningHour[] {
  return [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
    weekday,
    is_closed: allClosed || weekday === 7 || (weekday === 6 && satClosed),
  }));
}

const cal = (
  openingHours: CalendarOpeningHour[],
  holidays: WorkingDayCalendar['holidays'] = [],
): WorkingDayCalendar => ({ openingHours, holidays });

const holiday = (
  iso: string,
  opts: { annual?: boolean; closed?: boolean } = {},
) => ({
  observed_on: new Date(`${iso}T00:00:00.000Z`),
  repeats_annually: opts.annual ?? false,
  is_closed: opts.closed ?? true,
});

describe('working-days', () => {
  it('skips closed Saturday: Fri 2026-12-04 +1 = Mon 2026-12-07', () => {
    expect(addWorkingDays('2026-12-04', 1, cal(hours(true)))).toBe(
      '2026-12-07',
    );
  });

  it('uses open Saturday: Fri 2026-12-04 +1 = Sat 2026-12-05', () => {
    expect(addWorkingDays('2026-12-04', 1, cal(hours(false)))).toBe(
      '2026-12-05',
    );
  });

  it('counts working days, not calendar days', () => {
    expect(addWorkingDays('2026-12-04', 2, cal(hours(true)))).toBe(
      '2026-12-08',
    );
  });

  it('skips a closed one-off holiday', () => {
    const c = cal(hours(true), [holiday('2026-12-08')]);
    expect(addWorkingDays('2026-12-07', 1, c)).toBe('2026-12-09');
  });

  it('skips a closed annual holiday stored for an earlier year', () => {
    const c = cal(hours(true), [holiday('2025-12-08', { annual: true })]);
    expect(addWorkingDays('2026-12-07', 1, c)).toBe('2026-12-09');
  });

  it('treats a holiday with partial opening hours as working day', () => {
    const c = cal(hours(true), [holiday('2026-12-08', { closed: false })]);
    expect(isWorkingDay('2026-12-08', c)).toBe(true);
    expect(addWorkingDays('2026-12-07', 1, c)).toBe('2026-12-08');
  });

  it('opens a normally closed day via a non-closed holiday', () => {
    const c = cal(hours(true), [holiday('2026-12-06', { closed: false })]);
    expect(addWorkingDays('2026-12-05', 1, c)).toBe('2026-12-06');
  });

  it('uses seeded defaults when no opening hours exist (Sat open)', () => {
    expect(addWorkingDays('2026-12-04', 1, cal([]))).toBe('2026-12-05');
    expect(isWorkingDay('2026-12-06', cal([]))).toBe(false);
  });

  it('returns null when every weekday is closed', () => {
    expect(addWorkingDays('2026-12-04', 1, cal(hours(true, true)))).toBeNull();
  });

  it('returns null when 60 days are closed holidays', () => {
    const days = Array.from({ length: 61 }, (_, i) => {
      const d = new Date(Date.UTC(2026, 11, 5 + i));
      return holiday(d.toISOString().slice(0, 10));
    });
    expect(addWorkingDays('2026-12-04', 1, cal(hours(true), days))).toBeNull();
  });

  describe('resolvePrepareTargetDate', () => {
    const calendar = cal(hours(true));
    const run = (iso: string) =>
      resolvePrepareTargetDate({
        now: new Date(iso),
        timezone: 'Europe/Vienna',
        leadWorkingDays: 1,
        calendar,
      });

    it('uses the Vienna date at 23:30Z (Fri 00:30 Vienna) -> Mon', () => {
      expect(run('2026-03-26T23:30:00Z')).toBe('2026-03-30');
    });

    it('is correct over the DST change weekend', () => {
      expect(run('2026-03-27T12:00:00Z')).toBe('2026-03-30');
      expect(run('2026-03-28T12:00:00Z')).toBe('2026-03-30');
      expect(run('2026-03-29T12:00:00Z')).toBe('2026-03-30');
    });

    it('throws 422 TYRE_PREPARE_NO_WORKING_DAY', () => {
      expect.assertions(2);
      try {
        resolvePrepareTargetDate({
          now: new Date('2026-12-04T10:00:00Z'),
          timezone: 'Europe/Vienna',
          leadWorkingDays: 1,
          calendar: cal(hours(true, true)),
        });
      } catch (e) {
        expect(e).toBeInstanceOf(UnprocessableEntityException);
        expect((e as UnprocessableEntityException).getResponse()).toEqual({
          code: 'TYRE_PREPARE_NO_WORKING_DAY',
        });
      }
    });
  });
});
