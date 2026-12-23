import { AttendanceEventType } from '@prisma/client';
import type { AttendanceDaySummaryDto } from './dto/hr-clock.dto.js';

/** Working time without a recorded break above this many minutes triggers the break hint. */
export const BREAK_REQUIRED_AFTER_MINUTES = 6 * 60;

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
      workMinutes > BREAK_REQUIRED_AFTER_MINUTES && pauseMinutes === 0,
  };
}

export type AttendanceDayWindow = { day: string; start: Date; end: Date };

/** One shift (CLOCK_IN up to CLOCK_OUT, with its breaks) cut to one local day. */
export type AttendanceShiftSlice = {
  startAt: Date;
  /** Null while the shift runs or when a past shift was never closed. */
  endAt: Date | null;
  workMinutes: number;
  pauseMinutes: number;
  doctorMinutes: number;
  running: boolean;
};

const toMinute = (at: Date): Date =>
  new Date(Math.floor(at.getTime() / 60000) * 60000);

type ShiftPart = { from: Date; to: Date; open: boolean };

const isWithin = (at: Date, start: Date, end: Date) => at >= start && at < end;

/** An interval without a next event counts to `now` today; on another day it is listed, uncounted, only where it started. */
function clipOpenInterval(
  startedAt: Date,
  from: Date,
  now: Date,
  start: Date,
  end: Date,
): ShiftPart | null {
  if (isWithin(now, start, end)) {
    return { from, to: now > from ? now : from, open: true };
  }
  return startedAt < start ? null : { from, to: from, open: true };
}

/** The part of the interval `event` to `next` inside the day, or null when it has none (same rule as `summarizeAttendanceDay`). */
function clipInterval(
  event: SummaryEvent,
  next: SummaryEvent | undefined,
  now: Date,
  start: Date,
  end: Date,
): ShiftPart | null {
  const from = event.occurredAt < start ? start : event.occurredAt;
  if (from >= end) return null;
  if (!next) return clipOpenInterval(event.occurredAt, from, now, start, end);
  if (next.occurredAt <= start) return null;
  const to = next.occurredAt < end ? next.occurredAt : end;
  return { from, to, open: false };
}

const emptyShift = (startAt: Date): AttendanceShiftSlice => ({
  startAt,
  endAt: null,
  workMinutes: 0,
  pauseMinutes: 0,
  doctorMinutes: 0,
  running: false,
});

/** Intervals grouped per shift. `sorted` and `now` are whole minutes. */
function sliceShifts(
  sorted: readonly SummaryEvent[],
  now: Date,
  start: Date,
  end: Date,
): AttendanceShiftSlice[] {
  const shifts: AttendanceShiftSlice[] = [];
  let current: AttendanceShiftSlice | null = null;
  sorted.forEach((event, index) => {
    const bucket = BUCKET_BY_START[event.type];
    if (!bucket) {
      if (current) shifts.push(current);
      current = null;
      return;
    }
    const part = clipInterval(event, sorted[index + 1], now, start, end);
    if (!part) return;
    current ??= emptyShift(part.from);
    current[`${bucket}Minutes`] += wholeMinutes(
      part.to.getTime() - part.from.getTime(),
    );
    current.endAt = part.open ? null : part.to;
    current.running = part.open && isWithin(now, start, end);
  });
  if (current) shifts.push(current);
  return shifts;
}

export type AttendanceDayTotals = {
  day: string;
  shifts: AttendanceShiftSlice[];
  workMinutes: number;
  pauseMinutes: number;
  doctorMinutes: number;
  /** Past day whose last interval is never closed by a CLOCK_OUT (a shift over midnight closed later is complete). */
  incomplete: boolean;
};

/**
 * Day totals of one employee for several local days (AUT-2997): the same rule as `summarizeAttendanceDay`, applied
 * per day over one event list (including carry-in and the first event after the range). Days without any event
 * and without counted minutes are left out. Times count in whole minutes, so the day is the exact sum of its shifts
 * and every shift satisfies end - start = work + break + doctor (AUT-3016).
 */
export function summarizeAttendanceDays(
  events: readonly SummaryEvent[],
  days: readonly AttendanceDayWindow[],
  now: Date,
): AttendanceDayTotals[] {
  const sorted = events
    .map((e) => ({ type: e.type, occurredAt: toMinute(e.occurredAt) }))
    .sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
  const minuteNow = toMinute(now);
  const out: AttendanceDayTotals[] = [];
  for (const { day, start, end } of days) {
    const summary = summarizeAttendanceDay(sorted, minuteNow, start, end);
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
      minuteNow.getTime() >= start.getTime() &&
      minuteNow.getTime() < end.getTime();
    out.push({
      day,
      shifts: sliceShifts(sorted, minuteNow, start, end),
      workMinutes: summary.workMinutes,
      pauseMinutes: summary.pauseMinutes,
      doctorMinutes: summary.doctorMinutes,
      incomplete:
        !nowInDay &&
        !hasLater &&
        last !== undefined &&
        last.type !== AttendanceEventType.CLOCK_OUT,
    });
  }
  return out;
}
