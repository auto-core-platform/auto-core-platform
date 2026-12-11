import type { AttendanceEventType } from '@prisma/client';
import { summarizeAttendanceDay } from '../hr/hr-attendance-summary.js';
import {
  localDateForInstant,
  localDateStartUtc,
} from './workshop-kpi-reports.math.js';

type KpiAttendanceEvent = {
  employee_id: string;
  type: AttendanceEventType;
  occurred_at: Date;
};

/** Present minutes per `employeeId:date` (site-local day) and the local "today" used for the open-day rule. */
export type KpiAttendanceIndex = {
  minutes: Map<string, number>;
  today: string;
};

function nextIsoDate(isoDate: string): string {
  const next = new Date(`${isoDate}T00:00:00.000Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

/**
 * Present time per employee and local day from the effective attendance events
 * (CLOCK_IN until the next event; breaks and doctor visits excluded, same rule as the clock summary).
 */
export function buildAttendanceIndex(
  events: readonly KpiAttendanceEvent[],
  timezone: string,
  now: Date,
): KpiAttendanceIndex {
  const byDay = new Map<string, KpiAttendanceEvent[]>();
  for (const event of events) {
    const key = `${event.employee_id}:${localDateForInstant(event.occurred_at, timezone)}`;
    byDay.set(key, [...(byDay.get(key) ?? []), event]);
  }
  const minutes = new Map<string, number>();
  for (const [key, dayEvents] of byDay) {
    const date = key.slice(key.indexOf(':') + 1);
    const summary = summarizeAttendanceDay(
      dayEvents.map((event) => ({
        type: event.type,
        occurredAt: event.occurred_at,
      })),
      now,
      localDateStartUtc(date, timezone),
      localDateStartUtc(nextIsoDate(date), timezone),
    );
    minutes.set(key, summary.workMinutes);
  }
  return { minutes, today: localDateForInstant(now, timezone) };
}

/**
 * Present minutes of one scheduled day and whether it counts as "scheduled, but no clock-in and no leave".
 * Today never counts (the shift may still start).
 */
export function attendanceForDay(
  index: KpiAttendanceIndex,
  employeeId: string,
  date: string,
  availableMinutes: number,
  leaveMinutes: number | undefined,
): { attendedMinutes: number; missing: boolean } {
  const attendedMinutes = index.minutes.get(`${employeeId}:${date}`) ?? 0;
  const missing =
    attendedMinutes === 0 &&
    availableMinutes > 0 &&
    !leaveMinutes &&
    date < index.today;
  return { attendedMinutes, missing };
}
