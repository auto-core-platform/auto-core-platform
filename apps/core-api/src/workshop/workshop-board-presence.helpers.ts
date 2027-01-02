import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import {
  AttendanceEventType,
  LeaveDayPart,
  LeaveRequestStatus,
} from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { combinedDayPart } from '../hr/hr-attendance-leave.js';
import { EFFECTIVE_ATTENDANCE_WHERE } from '../hr/hr-attendance-sequence.js';

/** AUT-1868: today's presence of a mechanic, shown in the board column header. */
export enum BoardPresenceStatus {
  PRESENT = 'PRESENT',
  PAUSED = 'PAUSED',
  AT_DOCTOR = 'AT_DOCTOR',
  ON_LEAVE = 'ON_LEAVE',
  NOT_PRESENT = 'NOT_PRESENT',
  /** Caller may not read attendance (hr.attendance.read) and the mechanic is not on leave. */
  UNKNOWN = 'UNKNOWN',
}

export type BoardPresence = {
  presenceStatus: BoardPresenceStatus;
  presentSince: string | null;
  leaveUntil: string | null;
  leaveDayPart: LeaveDayPart | null;
};

type PresenceEvent = { type: AttendanceEventType; occurred_at: Date };

/** Mirrors the ADMINS gate of hr.attendance.read (operation-table.people.ts). */
export function canReadBoardAttendance(role: string | undefined): boolean {
  // AUT-4919: a custom role has no role name; it reads the clock with the permission itself.
  return (
    role === 'OWNER' ||
    role === 'ADMIN' ||
    TenantContextStorage.getCustomRolePermissions().has('hr.attendance.read')
  );
}

type PresenceEventRow = PresenceEvent & { employee_id: string };

const DAY_MS = 24 * 60 * 60 * 1000;

/** Open run of events (since the last CLOCK_OUT): its state and the first CLOCK_IN of the run. */
export function derivePresenceFromEvents(
  events: PresenceEvent[],
): Pick<BoardPresence, 'presenceStatus' | 'presentSince'> {
  let status = BoardPresenceStatus.NOT_PRESENT;
  let since: Date | null = null;
  for (const event of events) {
    if (event.type === AttendanceEventType.CLOCK_OUT) {
      status = BoardPresenceStatus.NOT_PRESENT;
      since = null;
    } else if (event.type === AttendanceEventType.CLOCK_IN) {
      status = BoardPresenceStatus.PRESENT;
      since ??= event.occurred_at;
    } else if (event.type === AttendanceEventType.PAUSE) {
      status = BoardPresenceStatus.PAUSED;
    } else {
      status = BoardPresenceStatus.AT_DOCTOR;
    }
  }
  return {
    presenceStatus: status,
    presentSince: since ? since.toISOString() : null,
  };
}

/**
 * Presence per mechanic for `today` (site-local day at UTC midnight). Same sources as HR staff availability:
 * effective attendance events and BOOKED leave. Someone clocked in counts as present even when leave is booked.
 */
/** Attendance (clock-in time, pause, doctor) is HR data: callers only load it with hr.attendance.read. */
function loadAttendanceEvents(
  prisma: PrismaService,
  tenantId: string,
  employeeIds: string[],
  today: Date,
): Promise<PresenceEventRow[]> {
  return prisma.attendanceEvent.findMany({
    where: {
      tenant_id: tenantId,
      employee_id: { in: employeeIds },
      occurred_at: { gte: new Date(today.getTime() - DAY_MS) },
      ...EFFECTIVE_ATTENDANCE_WHERE,
    },
    orderBy: [{ occurred_at: 'asc' }, { createdAt: 'asc' }],
    select: { employee_id: true, type: true, occurred_at: true },
  });
}

export async function loadBoardPresence(
  prisma: PrismaService,
  tenantId: string,
  employeeIds: string[],
  today: Date,
  canReadAttendance: boolean,
): Promise<Map<string, BoardPresence>> {
  const result = new Map<string, BoardPresence>();
  if (employeeIds.length === 0) return result;

  const [events, leaves] = await Promise.all([
    canReadAttendance
      ? loadAttendanceEvents(prisma, tenantId, employeeIds, today)
      : Promise.resolve<PresenceEventRow[]>([]),
    prisma.leaveRequest.findMany({
      where: {
        tenant_id: tenantId,
        employee_id: { in: employeeIds },
        status: LeaveRequestStatus.BOOKED,
        start_on: { lte: today },
        end_on: { gte: today },
      },
      select: { employee_id: true, end_on: true, day_part: true },
    }),
  ]);

  const eventsByEmployee = groupEventsByEmployee(events);
  const leaveInfo = latestLeaveInfo(leaves);
  for (const id of employeeIds) {
    result.set(
      id,
      presenceOf(
        canReadAttendance,
        eventsByEmployee.get(id) ?? [],
        leaveInfo.get(id),
      ),
    );
  }
  return result;
}

function groupEventsByEmployee(
  events: PresenceEventRow[],
): Map<string, PresenceEvent[]> {
  const byEmployee = new Map<string, PresenceEvent[]>();
  for (const event of events) {
    const list = byEmployee.get(event.employee_id) ?? [];
    list.push(event);
    byEmployee.set(event.employee_id, list);
  }
  return byEmployee;
}

type EmployeeLeaveInfo = { endOn: Date; dayPart: LeaveDayPart };

function latestLeaveInfo(
  leaves: Array<{
    employee_id: string;
    end_on: Date;
    day_part?: LeaveDayPart;
  }>,
): Map<string, EmployeeLeaveInfo> {
  const byEmployee = new Map<
    string,
    { endOn: Date; leaves: Array<{ id: string; dayPart: LeaveDayPart }> }
  >();
  for (const leave of leaves) {
    const entry = byEmployee.get(leave.employee_id);
    const dayPart = leave.day_part ?? LeaveDayPart.FULL;
    if (!entry) {
      byEmployee.set(leave.employee_id, {
        endOn: leave.end_on,
        leaves: [{ id: leave.employee_id, dayPart }],
      });
    } else {
      if (leave.end_on > entry.endOn) entry.endOn = leave.end_on;
      entry.leaves.push({ id: leave.employee_id, dayPart });
    }
  }
  const result = new Map<string, EmployeeLeaveInfo>();
  for (const [id, entry] of byEmployee) {
    result.set(id, {
      endOn: entry.endOn,
      dayPart: combinedDayPart(entry.leaves) ?? LeaveDayPart.FULL,
    });
  }
  return result;
}

/** One mechanic's presence. Without hr.attendance.read only leave is revealed. */
function presenceOf(
  canReadAttendance: boolean,
  events: PresenceEvent[],
  leave: EmployeeLeaveInfo | undefined,
): BoardPresence {
  const leaveUntil = leave ? leave.endOn.toISOString().slice(0, 10) : null;
  const leaveDayPart = leave ? leave.dayPart : null;
  if (!canReadAttendance) {
    return {
      presenceStatus: leave
        ? BoardPresenceStatus.ON_LEAVE
        : BoardPresenceStatus.UNKNOWN,
      presentSince: null,
      leaveUntil,
      leaveDayPart,
    };
  }
  const attendance = derivePresenceFromEvents(events);
  const onLeave =
    leave !== undefined &&
    attendance.presenceStatus === BoardPresenceStatus.NOT_PRESENT;
  return {
    presenceStatus: onLeave
      ? BoardPresenceStatus.ON_LEAVE
      : attendance.presenceStatus,
    presentSince: attendance.presentSince,
    leaveUntil,
    leaveDayPart,
  };
}
