import { describe, expect, it } from 'vitest';
import { AttendanceEventType as T } from '@prisma/client';
import {
  summarizeAttendanceDay,
  summarizeAttendanceDays,
} from './hr-attendance-summary.js';

const DAY_START = new Date('2026-12-04T23:00:00Z'); // 05.12. 00:00 Vienna
const DAY_END = new Date('2026-12-05T23:00:00Z');
const AFTER_DAY = new Date('2026-12-08T10:00:00Z');

const at = (hhmm: string) => new Date(`2026-12-05T${hhmm}:00Z`);

describe('summarizeAttendanceDay', () => {
  it('sums work and pause for a closed day (07:20-12:00, 12:30-17:00)', () => {
    const result = summarizeAttendanceDay(
      [
        { type: T.CLOCK_IN, occurredAt: at('06:20') },
        { type: T.PAUSE, occurredAt: at('11:00') },
        { type: T.CLOCK_IN, occurredAt: at('11:30') },
        { type: T.CLOCK_OUT, occurredAt: at('16:00') },
      ],
      AFTER_DAY,
      DAY_START,
      DAY_END,
    );
    expect(result).toEqual({
      workMinutes: 9 * 60 + 10,
      pauseMinutes: 30,
      doctorMinutes: 0,
      runningSince: null,
      breakMissing: false,
    });
  });

  it('reports doctor time separately from work time', () => {
    const result = summarizeAttendanceDay(
      [
        { type: T.CLOCK_IN, occurredAt: at('07:00') },
        { type: T.DOCTOR, occurredAt: at('09:00') },
        { type: T.CLOCK_IN, occurredAt: at('10:15') },
        { type: T.CLOCK_OUT, occurredAt: at('12:00') },
      ],
      AFTER_DAY,
      DAY_START,
      DAY_END,
    );
    expect(result.workMinutes).toBe(120 + 105);
    expect(result.doctorMinutes).toBe(75);
    expect(result.pauseMinutes).toBe(0);
  });

  it('counts an auto-closed shift (CLOCK_OUT written by the scheduler) as a normal interval', () => {
    const result = summarizeAttendanceDay(
      [
        { type: T.CLOCK_IN, occurredAt: at('07:00') },
        { type: T.CLOCK_OUT, occurredAt: at('21:00') },
      ],
      AFTER_DAY,
      DAY_START,
      DAY_END,
    );
    expect(result.workMinutes).toBe(14 * 60);
    expect(result.breakMissing).toBe(true);
  });

  it('runs up to now and exposes runningSince while clocked in today', () => {
    const result = summarizeAttendanceDay(
      [{ type: T.CLOCK_IN, occurredAt: at('07:00') }],
      at('09:30'),
      DAY_START,
      DAY_END,
    );
    expect(result.workMinutes).toBe(150);
    expect(result.runningSince).toEqual(at('07:00'));
    expect(result.breakMissing).toBe(false);
  });

  it('flags a missing break only after more than 6 h of work without pause', () => {
    const run = (end: string) =>
      summarizeAttendanceDay(
        [
          { type: T.CLOCK_IN, occurredAt: at('06:00') },
          { type: T.CLOCK_OUT, occurredAt: at(end) },
        ],
        AFTER_DAY,
        DAY_START,
        DAY_END,
      );
    expect(run('12:00').breakMissing).toBe(false);
    expect(run('12:01').breakMissing).toBe(true);
  });

  // 10:00 h of work from 06:00 with one break of `pause` minutes after 4 h.
  const tenHourShift = (pause: number) => {
    const plus = (minutes: number) =>
      new Date(at('06:00').getTime() + minutes * 60_000);
    return [
      { type: T.CLOCK_IN, occurredAt: plus(0) },
      { type: T.PAUSE, occurredAt: plus(240) },
      { type: T.CLOCK_IN, occurredAt: plus(240 + pause) },
      { type: T.CLOCK_OUT, occurredAt: plus(600 + pause) },
    ];
  };

  it.each([
    [0, true],
    [1, true],
    [29, true],
    [30, false],
  ])(
    'flags 10:00 h of work with %i minutes break: %s (AUT-3009)',
    (pause, expected) => {
      const result = summarizeAttendanceDay(
        tenHourShift(pause),
        AFTER_DAY,
        DAY_START,
        DAY_END,
      );
      expect(result).toMatchObject({
        workMinutes: 600,
        pauseMinutes: pause,
        breakMissing: expected,
      });
      expect(
        summarizeAttendanceDays(
          tenHourShift(pause),
          [
            {
              day: '2026-12-05',
              start: DAY_START,
              end: DAY_END,
              nightEnd: new Date('2026-12-05T05:00:00Z'),
              nightStart: new Date('2026-12-05T19:00:00Z'),
            },
          ],
          AFTER_DAY,
        ),
      ).toMatchObject([{ breakMissing: expected }]);
    },
  );

  it('does not count an open interval on a past day and has no running time', () => {
    const result = summarizeAttendanceDay(
      [{ type: T.CLOCK_IN, occurredAt: at('07:00') }],
      AFTER_DAY,
      DAY_START,
      DAY_END,
    );
    expect(result.workMinutes).toBe(0);
    expect(result.runningSince).toBeNull();
  });

  it('counts an open pause until now without a running work time', () => {
    const result = summarizeAttendanceDay(
      [
        { type: T.CLOCK_IN, occurredAt: at('07:00') },
        { type: T.PAUSE, occurredAt: at('11:00') },
      ],
      at('11:20'),
      DAY_START,
      DAY_END,
    );
    expect(result.workMinutes).toBe(240);
    expect(result.pauseMinutes).toBe(20);
    expect(result.runningSince).toBeNull();
  });

  it('returns zeros for an empty day', () => {
    expect(summarizeAttendanceDay([], AFTER_DAY, DAY_START, DAY_END)).toEqual({
      workMinutes: 0,
      pauseMinutes: 0,
      doctorMinutes: 0,
      runningSince: null,
      breakMissing: false,
    });
  });

  it('counts the part of a carried-in shift after day start and a day that begins with CLOCK_OUT (AUT-2589)', () => {
    const result = summarizeAttendanceDay(
      [
        { type: T.CLOCK_IN, occurredAt: new Date('2026-12-04T22:30:00Z') },
        { type: T.CLOCK_OUT, occurredAt: at('01:00') },
      ],
      AFTER_DAY,
      DAY_START,
      DAY_END,
    );
    expect(result.workMinutes).toBe(120);
  });

  it('cuts a shift at the day end using the following event', () => {
    const result = summarizeAttendanceDay(
      [
        { type: T.CLOCK_IN, occurredAt: at('22:30') },
        { type: T.CLOCK_OUT, occurredAt: new Date('2026-12-06T01:00:00Z') },
      ],
      AFTER_DAY,
      DAY_START,
      DAY_END,
    );
    expect(result.workMinutes).toBe(30);
  });

  it('counts a running shift from the previous day from 00:00 and keeps its start', () => {
    const now = new Date('2026-12-05T05:00:00Z');
    const result = summarizeAttendanceDay(
      [{ type: T.CLOCK_IN, occurredAt: new Date('2026-12-04T22:30:00Z') }],
      now,
      DAY_START,
      DAY_END,
    );
    expect(result.workMinutes).toBe(6 * 60);
    expect(result.runningSince).toEqual(new Date('2026-12-04T22:30:00Z'));
  });
});

describe('summarizeAttendanceDays (AUT-2997)', () => {
  // Vienna winter (UTC+1): 08.12. 22:00-09.12. 06:00 local, break 02:00-02:30.
  const HOUR = 3_600_000;
  const win = (day: string, startIso: string, endIso: string) => ({
    day,
    start: new Date(startIso),
    end: new Date(endIso),
    nightEnd: new Date(Date.parse(startIso) + 6 * HOUR),
    nightStart: new Date(Date.parse(startIso) + 20 * HOUR),
  });
  const DEC8 = win(
    '2026-12-08',
    '2026-12-07T23:00:00Z',
    '2026-12-08T23:00:00Z',
  );
  const DEC9 = win(
    '2026-12-09',
    '2026-12-08T23:00:00Z',
    '2026-12-09T23:00:00Z',
  );
  const NOW = new Date('2026-12-20T10:00:00Z');
  const night = [
    { type: T.CLOCK_IN, occurredAt: new Date('2026-12-08T21:00:00Z') },
    { type: T.PAUSE, occurredAt: new Date('2026-12-09T01:00:00Z') },
    { type: T.CLOCK_IN, occurredAt: new Date('2026-12-09T01:30:00Z') },
    { type: T.CLOCK_OUT, occurredAt: new Date('2026-12-09T05:00:00Z') },
  ];

  it('splits a night shift over midnight: 2:00 h and 5:30 h, both days complete', () => {
    const result = summarizeAttendanceDays(night, [DEC8, DEC9], NOW);
    expect(result).toEqual([
      {
        day: '2026-12-08',
        shifts: [expect.objectContaining({ workMinutes: 120 })],
        workMinutes: 120,
        pauseMinutes: 0,
        doctorMinutes: 0,
        nightMinutes: 120,
        breakMissing: false,
        incomplete: false,
      },
      {
        day: '2026-12-09',
        shifts: [expect.objectContaining({ workMinutes: 330 })],
        workMinutes: 330,
        pauseMinutes: 30,
        doctorMinutes: 0,
        nightMinutes: 330,
        breakMissing: false,
        incomplete: false,
      },
    ]);
    expect(result.reduce((sum, d) => sum + d.workMinutes, 0)).toBe(450);
  });

  it('counts only 20:00-06:00 work as night work, also for a shift still running today (AUT-3015)', () => {
    const events = [
      { type: T.CLOCK_IN, occurredAt: new Date('2026-12-09T03:00:00Z') },
    ];
    // 04:00 local, still running at 11:00 local: 2 h before 06:00 count.
    expect(
      summarizeAttendanceDays(events, [DEC9], new Date('2026-12-09T10:00:00Z')),
    ).toMatchObject([{ workMinutes: 420, nightMinutes: 120 }]);
    // Left open on a past day: nothing is counted.
    expect(summarizeAttendanceDays(events, [DEC9], NOW)).toMatchObject([
      { workMinutes: 0, nightMinutes: 0 },
    ]);
  });

  it('counts the shift without break on both days', () => {
    const result = summarizeAttendanceDays(
      [night[0], night[3]],
      [DEC8, DEC9],
      NOW,
    );
    expect(result.map((d) => d.workMinutes)).toEqual([120, 360]);
  });

  it('gives each month its share when the shift crosses the month border', () => {
    const dec31 = win(
      '2026-12-31',
      '2026-12-30T23:00:00Z',
      '2026-12-31T23:00:00Z',
    );
    const jan1 = win(
      '2027-01-01',
      '2026-12-31T23:00:00Z',
      '2027-01-01T23:00:00Z',
    );
    const events = [
      { type: T.CLOCK_IN, occurredAt: new Date('2026-12-31T21:00:00Z') },
      { type: T.CLOCK_OUT, occurredAt: new Date('2027-01-01T05:00:00Z') },
    ];
    // December query sees the clock-out as the first event after its range.
    expect(summarizeAttendanceDays(events, [dec31], NOW)).toMatchObject([
      { workMinutes: 120, incomplete: false },
    ]);
    // January query sees the clock-in as carry-in.
    expect(summarizeAttendanceDays(events, [jan1], NOW)).toMatchObject([
      { workMinutes: 360, incomplete: false },
    ]);
  });

  it('marks a past day incomplete when the shift is never closed', () => {
    const result = summarizeAttendanceDays([night[0]], [DEC8, DEC9], NOW);
    expect(result).toMatchObject([{ incomplete: true }]);
  });

  it('leaves out days without events and minutes', () => {
    expect(
      summarizeAttendanceDays(
        night,
        [win('2026-12-12', '2026-12-11T23:00:00Z', '2026-12-12T23:00:00Z')],
        NOW,
      ),
    ).toEqual([]);
  });
});

describe('summarizeAttendanceDays shifts (AUT-3016)', () => {
  const day = {
    day: '2026-12-09',
    start: new Date('2026-12-08T23:00:00Z'),
    end: new Date('2026-12-09T23:00:00Z'),
    nightEnd: new Date('2026-12-09T05:00:00Z'),
    nightStart: new Date('2026-12-09T19:00:00Z'),
  };
  const at = (type: (typeof T)[keyof typeof T], iso: string) => ({
    type,
    occurredAt: new Date(iso),
  });
  const LATER = new Date('2026-12-20T10:00:00Z');
  const span = (s: { startAt: Date; endAt: Date | null }) =>
    (s.endAt!.getTime() - s.startAt.getTime()) / 60000;

  it('lists two shifts of one day, each with end - start = work + break + doctor, despite seconds', () => {
    const [result] = summarizeAttendanceDays(
      [
        at(T.CLOCK_IN, '2026-12-09T05:00:40Z'),
        at(T.PAUSE, '2026-12-09T08:00:20Z'),
        at(T.CLOCK_IN, '2026-12-09T08:30:10Z'),
        at(T.CLOCK_OUT, '2026-12-09T12:00:05Z'),
        at(T.CLOCK_IN, '2026-12-09T13:00:59Z'),
        at(T.DOCTOR, '2026-12-09T15:00:00Z'),
        at(T.CLOCK_OUT, '2026-12-09T22:00:00Z'),
      ],
      [day],
      LATER,
    );
    expect(result.shifts).toEqual([
      expect.objectContaining({ workMinutes: 390, pauseMinutes: 30 }),
      expect.objectContaining({ workMinutes: 120, doctorMinutes: 420 }),
    ]);
    for (const s of result.shifts) {
      expect(span(s)).toBe(s.workMinutes + s.pauseMinutes + s.doctorMinutes);
    }
    expect(result.workMinutes).toBe(510);
  });

  it('marks the open shift of today as running without an end', () => {
    const [result] = summarizeAttendanceDays(
      [at(T.CLOCK_IN, '2026-12-09T05:00:00Z')],
      [day],
      new Date('2026-12-09T09:00:30Z'),
    );
    expect(result.shifts).toEqual([
      expect.objectContaining({ endAt: null, running: true, workMinutes: 240 }),
    ]);
  });

  it('keeps a never closed past shift without end and not running', () => {
    const [result] = summarizeAttendanceDays(
      [at(T.CLOCK_IN, '2026-12-09T05:00:00Z')],
      [day],
      LATER,
    );
    expect(result.shifts).toEqual([
      expect.objectContaining({ endAt: null, running: false, workMinutes: 0 }),
    ]);
  });

  it('cuts a shift over midnight at both day borders', () => {
    const [result] = summarizeAttendanceDays(
      [
        at(T.CLOCK_IN, '2026-12-08T21:00:00Z'),
        at(T.CLOCK_OUT, '2026-12-10T01:00:00Z'),
      ],
      [day],
      LATER,
    );
    expect(result.shifts).toEqual([
      expect.objectContaining({
        startAt: day.start,
        endAt: day.end,
        workMinutes: 1440,
      }),
    ]);
  });
});

describe('running night shift and whole minutes (AUT-3016)', () => {
  const win = (day: string, startIso: string, endIso: string) => ({
    day,
    start: new Date(startIso),
    end: new Date(endIso),
    nightEnd: new Date(Date.parse(startIso) + 6 * 3_600_000),
    nightStart: new Date(Date.parse(startIso) + 20 * 3_600_000),
  });
  const DEC31 = win('2026-12-31', '2026-12-30T23:00Z', '2026-12-31T23:00Z');
  const JAN1 = win('2027-01-01', '2026-12-31T23:00Z', '2027-01-01T23:00Z');
  const at = (type: (typeof T)[keyof typeof T], iso: string) => ({
    type,
    occurredAt: new Date(iso),
  });
  // Kommen 31.12. 22:00 Vienna, now 01.01. 02:00.
  const clockIn = at(T.CLOCK_IN, '2026-12-31T21:00:00Z');
  const NOW = new Date('2027-01-01T01:00:00Z');
  const running = { endAt: null, running: true };

  it('marks both days of a shift that runs over midnight, none incomplete', () => {
    expect(
      summarizeAttendanceDays([clockIn], [DEC31, JAN1], NOW),
    ).toMatchObject([
      { day: '2026-12-31', incomplete: false, shifts: [running] },
      { day: '2027-01-01', incomplete: false, shifts: [running] },
    ]);
  });

  it('marks the last day of a month when the shift runs into the next one', () => {
    const events = [
      clockIn,
      at(T.PAUSE, '2026-12-31T23:30:00Z'),
      at(T.CLOCK_IN, '2027-01-01T00:00:00Z'),
    ];
    expect(summarizeAttendanceDays(events, [DEC31], NOW)).toMatchObject([
      { incomplete: false, shifts: [running] },
    ]);
  });

  it('keeps an earlier closed shift of the same day closed', () => {
    const [result] = summarizeAttendanceDays(
      [
        at(T.CLOCK_IN, '2026-12-31T07:00:00Z'),
        at(T.CLOCK_OUT, '2026-12-31T11:00:00Z'),
        clockIn,
      ],
      [DEC31],
      NOW,
    );
    expect(result.shifts).toMatchObject([
      { running: false, workMinutes: 240 },
      running,
    ]);
  });

  it('keeps a shift open for more than 14 hours incomplete on its first day', () => {
    expect(
      summarizeAttendanceDays(
        [clockIn],
        [DEC31],
        new Date('2027-01-01T11:01:00Z'),
      ),
    ).toMatchObject([{ incomplete: true, shifts: [{ running: false }] }]);
  });

  it('gives day summary and day totals the same minutes for punches with seconds', () => {
    const events = [
      at(T.CLOCK_IN, '2027-01-01T06:00:50Z'),
      at(T.CLOCK_OUT, '2027-01-01T11:00:10Z'),
    ];
    const later = new Date('2027-01-05T10:00:00Z');
    const tile = summarizeAttendanceDay(events, later, JAN1.start, JAN1.end);
    const [row] = summarizeAttendanceDays(events, [JAN1], later);
    expect([tile.workMinutes, row.workMinutes]).toEqual([300, 300]);
  });

  it('keeps the stored seconds in runningSince', () => {
    const since = new Date('2027-01-01T06:00:50Z');
    const summary = summarizeAttendanceDay(
      [{ type: T.CLOCK_IN, occurredAt: since }],
      new Date('2027-01-01T08:00:10Z'),
      JAN1.start,
      JAN1.end,
    );
    expect(summary).toMatchObject({ runningSince: since, workMinutes: 120 });
  });
});
