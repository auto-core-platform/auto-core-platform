import { AttendanceEventType, LeaveRequestStatus } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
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
};

type PresenceEvent = { type: AttendanceEventType; occurred_at: Date };

/** Mirrors the ADMINS gate of hr.attendance.read (operation-table.people.ts). */
export function canReadBoardAttendance(role: string | undefined): boolean {
  return role === 'OWNER' || role === 'ADMIN';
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
    // Attendance (clock-in time, pause, doctor) is HR data: only callers with hr.attendance.read get it.
    !canReadAttendance
      ? Promise.resolve<PresenceEventRow[]>([])
      : prisma.attendanceEvent.findMany({
          where: {
            tenant_id: tenantId,
            employee_id: { in: employeeIds },
            occurred_at: { gte: new Date(today.getTime() - DAY_MS) },
            ...EFFECTIVE_ATTENDANCE_WHERE,
          },
          orderBy: [{ occurred_at: 'asc' }, { createdAt: 'asc' }],
          select: { employee_id: true, type: true, occurred_at: true },
        }),
    prisma.leaveRequest.findMany({
      where: {
        tenant_id: tenantId,
        employee_id: { in: employeeIds },
        status: LeaveRequestStatus.BOOKED,
        start_on: { lte: today },
        end_on: { gte: today },
      },
      select: { employee_id: true, end_on: true },
    }),
  ]);

  const eventsByEmployee = new Map<string, PresenceEvent[]>();
  for (const event of events) {
    const list = eventsByEmployee.get(event.employee_id) ?? [];
    list.push(event);
    eventsByEmployee.set(event.employee_id, list);
  }
  const leaveUntil = new Map<string, Date>();
  for (const leave of leaves) {
    const known = leaveUntil.get(leave.employee_id);
    if (!known || leave.end_on > known) {
      leaveUntil.set(leave.employee_id, leave.end_on);
    }
  }

  for (const id of employeeIds) {
    const end = leaveUntil.get(id);
    if (!canReadAttendance) {
      result.set(id, {
        presenceStatus: end
          ? BoardPresenceStatus.ON_LEAVE
          : BoardPresenceStatus.UNKNOWN,
        presentSince: null,
        leaveUntil: end ? end.toISOString().slice(0, 10) : null,
      });
      continue;
    }
    const attendance = derivePresenceFromEvents(eventsByEmployee.get(id) ?? []);
    const onLeave =
      end !== undefined &&
      attendance.presenceStatus === BoardPresenceStatus.NOT_PRESENT;
    result.set(id, {
      presenceStatus: onLeave
        ? BoardPresenceStatus.ON_LEAVE
        : attendance.presenceStatus,
      presentSince: attendance.presentSince,
      leaveUntil: end ? end.toISOString().slice(0, 10) : null,
    });
  }
  return result;
}
