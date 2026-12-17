import { AttendanceEventType as T } from '@prisma/client';
import { summarizeAttendanceDay } from './hr-attendance-summary.js';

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
