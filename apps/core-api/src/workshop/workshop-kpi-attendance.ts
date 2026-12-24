import type { AttendanceEventType } from '@prisma/client';
import { EFFECTIVE_ATTENDANCE_WHERE } from '../hr/hr-attendance-sequence.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { summarizeAttendanceDay } from '../hr/hr-attendance-summary.js';
import {
  localDateForInstant,
  localDateStartUtc,
} from './workshop-kpi-reports.math.js';

export type KpiAttendanceEvent = {
  employee_id: string;
  type: AttendanceEventType;
  occurred_at: Date;
};

/** Present minutes per `employeeId:date` (site-local day) and the local "today" used for the open-day rule. */
export type KpiAttendanceIndex = {
  minutes: Map<string, number>;
  /** `employeeId:date` keys with at least one CLOCK_IN. */
  clockedIn: Set<string>;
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
 * `events` hold the range plus, per employee, the last event before and the first after it, so a shift over
 * midnight is split at the local day border (AUT-2589) and the day totals add up to the clocked time.
 */
export function buildAttendanceIndex(
  events: readonly KpiAttendanceEvent[],
  timezone: string,
  now: Date,
  range: { from: string; to: string },
): KpiAttendanceIndex {
  const byEmployee = new Map<string, KpiAttendanceEvent[]>();
  for (const event of events) {
    byEmployee.set(event.employee_id, [
      ...(byEmployee.get(event.employee_id) ?? []),
      event,
    ]);
  }
  const minutes = new Map<string, number>();
  const clockedIn = new Set<string>();
  for (const [employeeId, employeeEvents] of byEmployee) {
    const summaryEvents = employeeEvents.map((event) => ({
      type: event.type,
      occurredAt: event.occurred_at,
    }));
    for (const event of employeeEvents) {
      if (event.type === 'CLOCK_IN') {
        clockedIn.add(
          `${employeeId}:${localDateForInstant(event.occurred_at, timezone)}`,
        );
      }
    }
    for (let date = range.from; date <= range.to; date = nextIsoDate(date)) {
      const summary = summarizeAttendanceDay(
        summaryEvents,
        now,
        localDateStartUtc(date, timezone),
        localDateStartUtc(nextIsoDate(date), timezone),
      );
      if (summary.workMinutes > 0) {
        minutes.set(`${employeeId}:${date}`, summary.workMinutes);
      }
    }
  }
  return { minutes, clockedIn, today: localDateForInstant(now, timezone) };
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
    !index.clockedIn.has(`${employeeId}:${date}`) &&
    availableMinutes > 0 &&
    !leaveMinutes &&
    date < index.today;
  return { attendedMinutes, missing };
}

/** Range events plus, per employee, the last event before and the first after it (shifts over midnight). */
/** Shifts are capped at 24 h; the carry-in and following lookups reach this far beyond the range (plus margin). */
const LOOKAROUND_MS = 3 * 24 * 3_600_000;

export async function loadKpiAttendanceEvents(
  prisma: PrismaService,
  tenantId: string,
  rangeStart: Date,
  rangeEnd: Date,
): Promise<KpiAttendanceEvent[]> {
  const base = {
    tenant_id: tenantId,
    // No role filter: past weeks must not follow today's role. Days without a productive share are skipped later.
    employee: { is: { tenant_id: tenantId } },
    ...EFFECTIVE_ATTENDANCE_WHERE,
  };
  const select = { employee_id: true, type: true, occurred_at: true };
  const [before, inside, after] = await Promise.all([
    prisma.attendanceEvent.findMany({
      where: {
        ...base,
        occurred_at: {
          gte: new Date(rangeStart.getTime() - LOOKAROUND_MS),
          lt: rangeStart,
        },
      },
      distinct: ['employee_id'],
      orderBy: [
        { employee_id: 'asc' },
        { occurred_at: 'desc' },
        { createdAt: 'desc' },
      ],
      select,
    }),
    prisma.attendanceEvent.findMany({
      where: { ...base, occurred_at: { gte: rangeStart, lt: rangeEnd } },
      select,
      orderBy: [{ occurred_at: 'asc' }, { createdAt: 'asc' }],
    }),
    prisma.attendanceEvent.findMany({
      where: {
        ...base,
        occurred_at: {
          gte: rangeEnd,
          lt: new Date(rangeEnd.getTime() + LOOKAROUND_MS),
        },
      },
      distinct: ['employee_id'],
      orderBy: [
        { employee_id: 'asc' },
        { occurred_at: 'asc' },
        { createdAt: 'asc' },
      ],
      select,
    }),
  ]);
  return [...before, ...inside, ...after];
}
