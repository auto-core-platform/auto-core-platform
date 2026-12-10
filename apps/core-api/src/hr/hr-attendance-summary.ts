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
 * Day totals from the effective events of one local day (single source for UI, export and KPIs).
 * Work = CLOCK_IN until the next event, pause = PAUSE until the next event, doctor likewise. An interval
 * still open at the last event is only counted up to `now` when `now` lies inside the day's window
 * ([dayStart, dayEnd)); on past days it stays uncounted (auto-close or a manager entry ends it).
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
    if (next) {
      totals[bucket] += next.occurredAt.getTime() - event.occurredAt.getTime();
      return;
    }
    if (nowInDay && now.getTime() > event.occurredAt.getTime()) {
      totals[bucket] += now.getTime() - event.occurredAt.getTime();
    }
    if (nowInDay && bucket === 'work') {
      runningSince = event.occurredAt;
    }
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
