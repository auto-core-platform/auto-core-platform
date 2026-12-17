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
