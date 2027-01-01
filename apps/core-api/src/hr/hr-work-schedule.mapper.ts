import type { EmployeeWorkScheduleVersionResponseDto } from './dto/hr-work-schedule.dto.js';
import type { ScheduleWithDays } from './hr-work-schedule.types.js';

export function toScheduleDateOnly(isoDate: string): Date {
  return new Date(`${isoDate}T00:00:00.000Z`);
}

export function toDateOnlyString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function toScheduleVersionResponse(
  schedule: ScheduleWithDays,
): EmployeeWorkScheduleVersionResponseDto {
  return {
    id: schedule.id,
    effectiveFrom: toDateOnlyString(schedule.effective_from),
    siteId: schedule.site_id,
    days: schedule.days.map((day) => ({
      id: day.id,
      weekday: day.weekday,
      isWorking: day.is_working,
      startTime: day.start_time,
      endTime: day.end_time,
      breakMinutes: day.break_minutes,
    })),
    createdAt: schedule.createdAt,
    updatedAt: schedule.updatedAt,
  };
}

export function findCurrentSchedule(
  history: ScheduleWithDays[],
  todayMs: number,
): ScheduleWithDays | null {
  let current: ScheduleWithDays | null = null;
  for (const schedule of history) {
    if (schedule.effective_from.getTime() <= todayMs) {
      current = schedule;
    }
  }
  return current;
}

/**
 * Versions come ascending by effective_from: the last one already in effect is current; without one (hire date in
 * the future) the earliest future version applies.
 */
export function currentScheduleByEmployee<
  T extends { employee_id: string; effective_from: Date },
>(schedules: T[], today: Date): Map<string, T> {
  const chosen = new Map<string, T>();
  for (const schedule of schedules) {
    const existing = chosen.get(schedule.employee_id);
    const inEffect = schedule.effective_from.getTime() <= today.getTime();
    if (!existing || inEffect) chosen.set(schedule.employee_id, schedule);
  }
  return chosen;
}
