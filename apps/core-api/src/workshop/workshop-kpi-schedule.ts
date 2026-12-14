import { expectedMinutesForScheduleDay } from '../hr/hr-work-schedule.time.js';
import { enumerateDates, toIsoDate } from './workshop-kpi-reports.math.js';

export type ScheduleRecord = {
  employee_id: string;
  site_id: string | null;
  effective_from: Date;
  days: Array<{
    weekday: number;
    is_working: boolean;
    start_time: string | null;
    end_time: string | null;
    break_minutes: number;
  }>;
};

/** Availability never counts days after today (site time zone). */
export function effectiveEndDate(to: string, today: string): string {
  return to > today ? today : to;
}

/** Share of the scheduled workday (start to end) that has passed at `minuteOfDay`, clamped to 0..1. */
export function elapsedWorkdayFraction(
  startTime: string,
  endTime: string,
  minuteOfDay: number,
): number {
  const toMinutes = (value: string) => {
    const [hour, minute] = value.split(':').map(Number);
    return hour * 60 + minute;
  };
  const start = toMinutes(startTime);
  const span = toMinutes(endTime) - start;
  if (span <= 0) return 1;
  return Math.min(1, Math.max(0, (minuteOfDay - start) / span));
}

export function dateOnly(isoDate: string): Date {
  return new Date(`${isoDate}T00:00:00.000Z`);
}

export function weekdayForDate(isoDate: string): number {
  const weekday = dateOnly(isoDate).getUTCDay();
  return weekday === 0 ? 7 : weekday;
}

export function isHolidayClosed(
  isoDate: string,
  holidays: Array<{
    observed_on: Date;
    repeats_annually: boolean;
    is_closed: boolean;
  }>,
): boolean {
  const [year, month, day] = isoDate.split('-').map(Number);
  const holiday = holidays.find((candidate) => {
    const monthMatches = candidate.observed_on.getUTCMonth() + 1 === month;
    const dayMatches = candidate.observed_on.getUTCDate() === day;
    if (!monthMatches || !dayMatches) return false;
    if (!candidate.repeats_annually) {
      return candidate.observed_on.getUTCFullYear() === year;
    }
    return !(month === 2 && day === 29 && !isLeapYear(year));
  });
  return holiday?.is_closed ?? false;
}

function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

export function leaveMinutesByEmployeeDate(
  leaveRequests: Array<{
    employee_id: string;
    start_on: Date;
    end_on: Date;
    minutes_charged: number;
  }>,
  schedules: ScheduleRecord[],
): Map<string, number> {
  const allocations = new Map<string, number>();
  for (const leave of leaveRequests) {
    const days = enumerateDates(
      toIsoDate(leave.start_on),
      toIsoDate(leave.end_on),
    )
      .map((date) => {
        const schedule = resolveSchedule(schedules, leave.employee_id, date);
        const scheduleDay = schedule?.days.find(
          (day) => day.weekday === weekdayForDate(date),
        );
        return {
          date,
          siteId: schedule?.site_id,
          minutes: scheduleDay ? expectedMinutesForScheduleDay(scheduleDay) : 0,
        };
      })
      .filter(
        (day) =>
          day.minutes > 0 && day.siteId !== null && day.siteId !== undefined,
      );
    const totalScheduledMinutes = days.reduce(
      (total, day) => total + day.minutes,
      0,
    );
    if (totalScheduledMinutes === 0) continue;
    for (const day of days) {
      const minutes = Math.min(
        day.minutes,
        (leave.minutes_charged * day.minutes) / totalScheduledMinutes,
      );
      const key = `${leave.employee_id}:${day.siteId}:${day.date}`;
      allocations.set(key, (allocations.get(key) ?? 0) + minutes);
    }
  }
  return allocations;
}

export function resolveSchedule(
  schedules: ScheduleRecord[],
  employeeId: string,
  date: string,
) {
  const dateValue = dateOnly(date).getTime();
  let resolved: ScheduleRecord | undefined;
  for (const schedule of schedules) {
    if (schedule.employee_id !== employeeId) continue;
    if (schedule.effective_from.getTime() > dateValue) break;
    resolved = schedule;
  }
  return resolved;
}
