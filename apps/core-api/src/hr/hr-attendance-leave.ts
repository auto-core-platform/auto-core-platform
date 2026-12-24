import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  LeaveDayPart,
  LeaveRequestStatus,
  LeaveType,
  type Prisma,
} from '@prisma/client';
import {
  formatLocalDate,
  parseLocalDate,
  zonedWallClockToUtc,
} from '../workshop/workshop-planner.time.js';

/** AUT-2685: punching on a day with booked vacation. */
export const ATTENDANCE_ON_LEAVE_DAY = 'ATTENDANCE_ON_LEAVE_DAY';

export const ATTENDANCE_ON_LEAVE_DAY_REASON_REQUIRED =
  'ATTENDANCE_ON_LEAVE_DAY_REASON_REQUIRED';

export type LeaveOnDay = { id: string; dayPart: LeaveDayPart };

type LeaveClient = {
  leaveRequest: Pick<Prisma.LeaveRequestDelegate, 'findMany'>;
};

/** Half-day vacation covers the morning (before 12:00 local) or the afternoon (from 12:00 local). */
function coversInstant(
  dayPart: LeaveDayPart,
  occurredAt: Date,
  timezone: string,
  dayText: string,
): boolean {
  if (dayPart === LeaveDayPart.FULL) return true;
  const { year, month, day } = parseLocalDate(dayText);
  const noon = zonedWallClockToUtc(timezone, year, month, day, 12, 0);
  return dayPart === LeaveDayPart.MORNING
    ? occurredAt.getTime() < noon.getTime()
    : occurredAt.getTime() >= noon.getTime();
}

/**
 * Confirmed (BOOKED) absences of the employee on the local day, of every type unless `leaveType` narrows it;
 * cancelled, rejected and pending never match.
 */
export async function findLeaveOnDay(
  client: LeaveClient,
  tenantId: string,
  employeeId: string,
  dayText: string,
  leaveType?: LeaveType,
): Promise<LeaveOnDay[]> {
  const day = new Date(`${dayText}T00:00:00Z`);
  const rows = await client.leaveRequest.findMany({
    where: {
      tenant_id: tenantId,
      employee_id: employeeId,
      status: LeaveRequestStatus.BOOKED,
      leave_type: leaveType,
      start_on: { lte: day },
      end_on: { gte: day },
    },
    select: { id: true, day_part: true },
  });
  return rows.map((row) => ({ id: row.id, dayPart: row.day_part }));
}

/** The booked vacation that blocks a clock-in at `occurredAt`, or null. */
export async function findBlockingLeave(
  client: LeaveClient,
  tenantId: string,
  employeeId: string,
  occurredAt: Date,
  timezone: string,
): Promise<LeaveOnDay | null> {
  const dayText = formatLocalDate(occurredAt, timezone);
  const leaves = await findLeaveOnDay(
    client,
    tenantId,
    employeeId,
    dayText,
    LeaveType.VACATION,
  );
  return (
    leaves.find((leave) =>
      coversInstant(leave.dayPart, occurredAt, timezone, dayText),
    ) ?? null
  );
}

export function attendanceOnLeaveDay(): ConflictException {
  return new ConflictException({
    code: ATTENDANCE_ON_LEAVE_DAY,
    message: 'Vacation is booked for this day; clocking in is not possible',
  });
}

/** An ADMIN entry on a vacation day needs a reason. */
export function attendanceOnLeaveReasonRequired(): BadRequestException {
  return new BadRequestException({
    code: ATTENDANCE_ON_LEAVE_DAY_REASON_REQUIRED,
    message: 'Vacation is booked for this day; a reason is required',
  });
}

/** One effective day part of all booked absences of the day (MORNING + AFTERNOON make a full day). */
export function combinedDayPart(
  leaves: readonly LeaveOnDay[],
): LeaveDayPart | null {
  const parts = new Set(leaves.map((leave) => leave.dayPart));
  if (parts.size === 0) return null;
  if (parts.has(LeaveDayPart.FULL)) return LeaveDayPart.FULL;
  if (parts.has(LeaveDayPart.MORNING) && parts.has(LeaveDayPart.AFTERNOON)) {
    return LeaveDayPart.FULL;
  }
  return parts.has(LeaveDayPart.MORNING)
    ? LeaveDayPart.MORNING
    : LeaveDayPart.AFTERNOON;
}

/**
 * Absence plus worked time inside the absent part of the day. `workedMinutes(from, to)` is the work in that
 * range; the other half of a half-day absence may be worked without a conflict.
 */
export function hasLeaveWorkConflict(
  leaves: readonly LeaveOnDay[],
  workedMinutes: (from: Date, to: Date) => number,
  dayStart: Date,
  noon: Date,
  dayEnd: Date,
): boolean {
  const part = combinedDayPart(leaves);
  if (!part) return false;
  const from = part === LeaveDayPart.AFTERNOON ? noon : dayStart;
  const to = part === LeaveDayPart.MORNING ? noon : dayEnd;
  return workedMinutes(from, to) > 0;
}
