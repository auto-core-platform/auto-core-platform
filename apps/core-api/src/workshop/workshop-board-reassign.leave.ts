import { LeaveDayPart } from '@prisma/client';
import { combinedDayPart } from '../hr/hr-attendance-leave.js';
import {
  formatLocalDate,
  parseLocalDate,
  zonedWallClockToUtc,
} from './workshop-planner.time.js';
import { BOARD_TIME_ZONE } from './workshop-board-scope.js';

export interface BoardLeave {
  employee_id: string;
  start_on: Date;
  end_on: Date;
  day_part: LeaveDayPart;
}

export interface Appointment {
  scheduled_start_at: Date | null;
  scheduled_end_at: Date | null;
}

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

/** Booked absence of one employee on a day; null when there is none. */
export function leavePartOn(
  leaves: BoardLeave[],
  employeeId: string,
  day: string,
): LeaveDayPart | null {
  return combinedDayPart(
    leaves
      .filter(
        (leave) =>
          leave.employee_id === employeeId &&
          isoDay(leave.start_on) <= day &&
          isoDay(leave.end_on) >= day,
      )
      .map((leave) => ({ id: leave.employee_id, dayPart: leave.day_part })),
  );
}

export function isHalfDay(part: LeaveDayPart | null | undefined): boolean {
  return part === LeaveDayPart.MORNING || part === LeaveDayPart.AFTERNOON;
}

/** True when the appointment of `day` reaches into the absent half (split at 12:00 local). */
export function appointmentInLeave(
  part: LeaveDayPart | null,
  appointment: Appointment,
  day: string,
): boolean {
  const start = appointment.scheduled_start_at;
  if (!isHalfDay(part) || !start) return false;
  if (formatLocalDate(start, BOARD_TIME_ZONE) !== day) return false;
  const date = parseLocalDate(day);
  const noon = zonedWallClockToUtc(
    BOARD_TIME_ZONE,
    date.year,
    date.month,
    date.day,
    12,
    0,
  );
  const end = appointment.scheduled_end_at ?? start;
  return part === LeaveDayPart.MORNING
    ? start < noon
    : end > noon || start >= noon;
}
