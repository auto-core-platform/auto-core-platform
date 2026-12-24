import { AttendanceEventType } from '@prisma/client';
import type { AttendanceDaySummaryDto } from './dto/hr-clock.dto.js';

/** Above this much working time a day needs a break (AZG § 11); a shorter one triggers the break hint. */
export const BREAK_REQUIRED_AFTER_MINUTES = 6 * 60;
export const BREAK_REQUIRED_MINUTES = 30;

export type SummaryEvent = { type: AttendanceEventType; occurredAt: Date };

type Bucket = 'work' | 'pause' | 'doctor';

const BUCKET_BY_START: Partial<Record<AttendanceEventType, Bucket>> = {
  [AttendanceEventType.CLOCK_IN]: 'work',
  [AttendanceEventType.PAUSE]: 'pause',
  [AttendanceEventType.DOCTOR]: 'doctor',
};

function wholeMinutes(ms: number): number {
  return Math.max(0, Math.floor(ms / 60000));
}

/**
 * Day totals for the local day [dayStart, dayEnd) (single source for UI, export and KPIs).
 * `events` are the effective events around the day, including the last one before `dayStart` (carry-in) and the
 * first one after `dayEnd`: every interval (work = CLOCK_IN, pause = PAUSE, doctor likewise, each until the next
 * event) is cut to the day, so a shift over midnight counts on both days (AUT-2589). An interval still open at the
 * last event counts up to `now` only when `now` lies inside the day; on a past day it stays uncounted
 * (auto-close or a manager entry ends it).
 */
export function summarizeAttendanceDay(
  events: readonly SummaryEvent[],
  now: Date,
  dayStart: Date,
  dayEnd: Date,
): AttendanceDaySummaryDto {
  const sorted = [...events].sort(
    (a, b) => a.occurredAt.getTime() - b.occurredAt.getTime(),
  );
  const totals: Record<Bucket, number> = { work: 0, pause: 0, doctor: 0 };
  let runningSince: Date | null = null;
  const nowInDay =
    now.getTime() >= dayStart.getTime() && now.getTime() < dayEnd.getTime();

  sorted.forEach((event, index) => {
    const bucket = BUCKET_BY_START[event.type];
    if (!bucket) return;
    const next = sorted[index + 1];
    if (!next && !nowInDay) return;
    const from = Math.max(event.occurredAt.getTime(), dayStart.getTime());
    const to = Math.min((next?.occurredAt ?? now).getTime(), dayEnd.getTime());
    if (to > from) totals[bucket] += to - from;
    if (!next && bucket === 'work') runningSince = event.occurredAt;
  });

  const workMinutes = wholeMinutes(totals.work);
  const pauseMinutes = wholeMinutes(totals.pause);
  return {
    workMinutes,
    pauseMinutes,
    doctorMinutes: wholeMinutes(totals.doctor),
    runningSince,
    breakMissing:
      workMinutes > BREAK_REQUIRED_AFTER_MINUTES &&
      pauseMinutes < BREAK_REQUIRED_MINUTES,
  };
}

export type AttendanceDayWindow = {
  day: string;
  start: Date;
  end: Date;
  /** 06:00 and 20:00 local: work before and after them is night work (AUT-3015). */
  nightEnd: Date;
  nightStart: Date;
};

export type AttendanceDayTotals = {
  day: string;
  workMinutes: number;
  pauseMinutes: number;
  doctorMinutes: number;
  /** Work between 20:00 and 06:00 local of this calendar day. */
  nightMinutes: number;
  /** Same rule as the day summary: break too short for the working time. */
  breakMissing: boolean;
  /** Past day whose last interval is never closed by a CLOCK_OUT (a shift over midnight closed later is complete). */
  incomplete: boolean;
};

/**
 * Work inside a part of the day. A running interval ends at `now` first, so the morning window of today still
 * counts it after 06:00.
 */
function workMinutesBetween(
  sorted: readonly SummaryEvent[],
  now: Date,
  from: Date,
  to: Date,
): number {
  const last = sorted[sorted.length - 1];
  const closed =
    last && last.type !== AttendanceEventType.CLOCK_OUT && last.occurredAt < now
      ? [...sorted, { type: AttendanceEventType.CLOCK_OUT, occurredAt: now }]
      : sorted;
  return summarizeAttendanceDay(closed, now, from, to).workMinutes;
}

/** Night work of one local day; an interval left open on a past day stays uncounted, like the day total. */
function nightWorkMinutes(
  sorted: readonly SummaryEvent[],
  now: Date,
  { start, end, nightEnd, nightStart }: AttendanceDayWindow,
): number {
  const nowInDay =
    now.getTime() >= start.getTime() && now.getTime() < end.getTime();
  const upTo = nowInDay ? now : new Date(0);
  return (
    workMinutesBetween(sorted, upTo, start, nightEnd) +
    workMinutesBetween(sorted, upTo, nightStart, end)
  );
}

/**
 * Day totals of one employee for several local days (AUT-2997): the same rule as `summarizeAttendanceDay`, applied
 * per day over one event list (including carry-in and the first event after the range). Days without any event
 * and without counted minutes are left out.
 */
export function summarizeAttendanceDays(
  events: readonly SummaryEvent[],
  days: readonly AttendanceDayWindow[],
  now: Date,
): AttendanceDayTotals[] {
  const sorted = [...events].sort(
    (a, b) => a.occurredAt.getTime() - b.occurredAt.getTime(),
  );
  const out: AttendanceDayTotals[] = [];
  for (const window of days) {
    const { day, start, end } = window;
    const summary = summarizeAttendanceDay(sorted, now, start, end);
    const hasEvent = sorted.some(
      (e) =>
        e.occurredAt.getTime() >= start.getTime() &&
        e.occurredAt.getTime() < end.getTime(),
    );
    const counted =
      summary.workMinutes + summary.pauseMinutes + summary.doctorMinutes;
    if (!hasEvent && counted === 0) continue;
    const lastUntilEnd = sorted.filter(
      (e) => e.occurredAt.getTime() < end.getTime(),
    );
    const last = lastUntilEnd[lastUntilEnd.length - 1];
    const hasLater = sorted.length > lastUntilEnd.length;
    const nowInDay =
      now.getTime() >= start.getTime() && now.getTime() < end.getTime();
    out.push({
      day,
      workMinutes: summary.workMinutes,
      pauseMinutes: summary.pauseMinutes,
      doctorMinutes: summary.doctorMinutes,
      nightMinutes: nightWorkMinutes(sorted, now, window),
      breakMissing: summary.breakMissing,
      incomplete:
        !nowInDay &&
        !hasLater &&
        last !== undefined &&
        last.type !== AttendanceEventType.CLOCK_OUT,
    });
  }
  return out;
}
