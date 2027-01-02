import { describe, expect, it } from 'vitest';
import { AttendanceEventType } from '@prisma/client';
import { evaluateAttendanceHints } from './hr-attendance-hints.js';
import {
  countryDefaultRules,
  resolveRules,
  type AttendanceRuleProfile,
} from './hr-attendance-rules.js';
import type { SummaryEvent } from './hr-attendance-summary.js';

const ZONE = 'Europe/Vienna';
const AT = countryDefaultRules('AT');
const DE = countryDefaultRules('DE');

const { CLOCK_IN, CLOCK_OUT, PAUSE } = AttendanceEventType;
/** `2026-12-07T08:00` in Vienna winter time (UTC+1). */
const ev = (type: AttendanceEventType, local: string): SummaryEvent => ({
  type,
  occurredAt: new Date(`${local}:00+01:00`),
});
const shift = (from: string, to: string) => [
  ev(CLOCK_IN, from),
  ev(CLOCK_OUT, to),
];

function evaluate(
  events: SummaryEvent[],
  from: string,
  to = from,
  rules: AttendanceRuleProfile = AT.adult,
  now = new Date('2027-03-01T00:00:00Z'),
) {
  return evaluateAttendanceHints(events, {
    from,
    to,
    now,
    timezone: ZONE,
    rulesFor: () => rules,
  });
}

const hintsOf = (result: ReturnType<typeof evaluate>, kind: string) =>
  result.hints.filter((h) => h.kind === kind);

describe('working time hints (AUT-3010)', () => {
  it('presets AT, DE and the youth profiles from the decision table', () => {
    expect(AT.adult).toMatchObject({
      dailyMaxMinutes: 720,
      weeklyMaxMinutes: 3600,
      averageMaxMinutes: 2880,
      averageWeeks: 17,
      restMinMinutes: 660,
      breakAfterMinutes: 360,
      breakMinMinutes: 30,
      longBreakMinMinutes: null,
    });
    expect(DE.adult).toMatchObject({
      dailyMaxMinutes: 600,
      weeklyMaxMinutes: 3600,
      averageWeeks: 24,
      restMinMinutes: 660,
      longBreakAfterMinutes: 540,
      longBreakMinMinutes: 45,
    });
    expect(AT.youth).toMatchObject({
      dailyMaxMinutes: 480,
      weeklyMaxMinutes: 2400,
      restMinMinutes: 720,
      breakAfterMinutes: 270,
      breakMinMinutes: 30,
    });
    expect(Object.values(DE.youth).every((v) => v === null)).toBe(true);
  });

  it('keeps tenant values over the default and ignores junk', () => {
    const rules = resolveRules(
      {
        adult: {
          dailyMaxMinutes: 540,
          weeklyMaxMinutes: null,
          restMinMinutes: 'x',
        },
      },
      'AT',
    );
    expect(rules.adult.dailyMaxMinutes).toBe(540);
    expect(rules.adult.weeklyMaxMinutes).toBeNull();
    expect(rules.adult.restMinMinutes).toBe(660);
  });

  it('WHEN a shift ends 21:00 and the next starts 22:00 THEN the rest hint shows 1 h against 11 h', () => {
    const result = evaluate(
      [
        ...shift('2026-12-07T13:00', '2026-12-07T21:00'),
        ...shift('2026-12-07T22:00', '2026-12-07T23:00'),
      ],
      '2026-12-07',
    );
    expect(hintsOf(result, 'REST')).toEqual([
      {
        kind: 'REST',
        day: '2026-12-07',
        actualMinutes: 60,
        limitMinutes: 660,
        weeks: null,
      },
    ]);
  });

  it('WHEN a day has more than 12 h of work THEN the daily hint shows actual and limit', () => {
    const result = evaluate(
      [
        ...shift('2026-12-07T06:00', '2026-12-07T12:00'),
        ...shift('2026-12-07T12:30', '2026-12-07T19:30'),
      ],
      '2026-12-07',
    );
    expect(hintsOf(result, 'DAILY_WORK')).toMatchObject([
      { actualMinutes: 780, limitMinutes: 720 },
    ]);
  });

  it('counts a night shift on the day it starts', () => {
    const result = evaluate(
      shift('2026-12-07T18:00', '2026-12-08T07:00'),
      '2026-12-07',
      '2026-12-08',
    );
    expect(hintsOf(result, 'DAILY_WORK')).toMatchObject([
      { day: '2026-12-07', actualMinutes: 780 },
    ]);
  });

  it('WHEN the break is only too short THEN the break hint shows it, and DE expects 45 min above 9 h', () => {
    const events = [
      ev(CLOCK_IN, '2026-12-07T07:00'),
      ev(PAUSE, '2026-12-07T12:00'),
      ev(CLOCK_IN, '2026-12-07T12:20'),
      ev(CLOCK_OUT, '2026-12-07T17:00'),
    ];
    expect(hintsOf(evaluate(events, '2026-12-07'), 'BREAK')).toMatchObject([
      { actualMinutes: 20, limitMinutes: 30 },
    ]);
    const longDe = evaluate(events, '2026-12-07', '2026-12-07', {
      ...DE.adult,
    });
    expect(hintsOf(longDe, 'BREAK')).toMatchObject([{ limitMinutes: 45 }]);
  });

  it('counts clocking out for lunch as a break', () => {
    const result = evaluate(
      [
        ...shift('2026-12-07T07:00', '2026-12-07T12:00'),
        ...shift('2026-12-07T12:45', '2026-12-07T16:00'),
      ],
      '2026-12-07',
    );
    expect(hintsOf(result, 'BREAK')).toEqual([]);
    expect(hintsOf(result, 'REST')).toEqual([]);
  });

  it('WHEN a week exceeds 60 h THEN week total, average and the weekly hint appear', () => {
    const events = [7, 8, 9, 10, 11, 12].flatMap((d) => {
      const day = `2026-12-${String(d).padStart(2, '0')}`;
      return shift(`${day}T06:00`, `${day}T17:00`);
    });
    const result = evaluate(events, '2026-12-09');
    expect(result.weeks).toEqual([
      {
        weekStart: '2026-12-07',
        workMinutes: 3960,
        averageMinutes: Math.floor(3960 / 17),
        averageWeeks: 17,
      },
    ]);
    expect(hintsOf(result, 'WEEKLY_WORK')).toMatchObject([
      { day: '2026-12-07', actualMinutes: 3960, limitMinutes: 3600 },
    ]);
  });

  it('WHEN the average of the weeks exceeds 48 h THEN the average hint names the weeks', () => {
    const rules = { ...AT.adult, averageWeeks: 2 };
    const events = [
      '2026-11-30',
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
      '2026-12-10',
      '2026-12-11',
    ].flatMap((day) => shift(`${day}T06:00`, `${day}T16:00`));
    const result = evaluate(events, '2026-12-07', '2026-12-13', rules);
    expect(hintsOf(result, 'AVERAGE_WORK')).toMatchObject([
      { actualMinutes: 3000, limitMinutes: 2880, weeks: 2 },
    ]);
  });

  it('checks nothing for empty limits and without events', () => {
    const long = shift('2026-12-07T00:30', '2026-12-07T23:00');
    expect(evaluate(long, '2026-12-07', '2026-12-07', DE.youth).hints).toEqual(
      [],
    );
    expect(evaluate([], '2026-12-07')).toEqual({ hints: [], weeks: [] });
  });

  it('counts event times in whole minutes like the day totals', () => {
    const at = (type: AttendanceEventType, time: string): SummaryEvent => ({
      type,
      occurredAt: new Date(`2026-12-07T${time}+01:00`),
    });
    const result = evaluate(
      [
        at(CLOCK_IN, '08:00:50'),
        at(PAUSE, '12:00:50'),
        at(CLOCK_IN, '12:30:10'),
        at(CLOCK_OUT, '16:00:00'),
      ],
      '2026-12-07',
    );
    expect(hintsOf(result, 'BREAK')).toEqual([]);
  });

  it('does not count a forgotten Gehen up to now', () => {
    const result = evaluate([ev(CLOCK_IN, '2026-12-07T08:00')], '2026-12-07');
    expect(result.hints).toEqual([]);
  });

  it('counts a running shift up to now', () => {
    const result = evaluate(
      [ev(CLOCK_IN, '2026-12-07T06:00')],
      '2026-12-07',
      '2026-12-07',
      AT.adult,
      new Date('2026-12-07T19:00:00+01:00'),
    );
    expect(hintsOf(result, 'DAILY_WORK')).toMatchObject([
      { actualMinutes: 780 },
    ]);
  });
});
