import { ConflictException } from '@nestjs/common';
import {
  AttendanceEventSource,
  AttendanceEventType,
  Prisma,
} from '@prisma/client';
import {
  EFFECTIVE_ATTENDANCE_WHERE,
  deriveAttendanceState,
} from '../hr/hr-attendance-sequence.js';

export const MECHANIC_ATTENDANCE_REQUIRED = 'MECHANIC_ATTENDANCE_REQUIRED';

/**
 * AUT-1492: order time must lie inside the attendance. Starting a task while the mechanic is not clocked in is
 * refused with 409 `MECHANIC_ATTENDANCE_REQUIRED`, unless the request asks to clock in as well. Then the CLOCK_IN
 * event is written in the caller's transaction, so attendance and labor entry start together.
 */
export async function ensureMechanicClockedIn(
  tx: Prisma.TransactionClient,
  params: { tenantId: string; employeeId: string; clockIn: boolean },
): Promise<void> {
  const { tenantId, employeeId, clockIn } = params;
  const lastEvent = await tx.attendanceEvent.findFirst({
    where: {
      tenant_id: tenantId,
      employee_id: employeeId,
      ...EFFECTIVE_ATTENDANCE_WHERE,
    },
    orderBy: [{ occurred_at: 'desc' }, { createdAt: 'desc' }],
  });
  const state = deriveAttendanceState(lastEvent?.type);
  if (state === 'CLOCKED_IN') return;

  if (!clockIn) {
    throw new ConflictException({
      code: MECHANIC_ATTENDANCE_REQUIRED,
      message: 'Clock in before starting a task.',
      clockState: state,
    });
  }

  // Never earlier than the last event, so the sequence stays ordered.
  const now = new Date();
  const occurredAt =
    lastEvent && lastEvent.occurred_at > now ? lastEvent.occurred_at : now;
  await tx.attendanceEvent.create({
    data: {
      tenant_id: tenantId,
      employee_id: employeeId,
      type: AttendanceEventType.CLOCK_IN,
      source: AttendanceEventSource.SELF,
      occurred_at: occurredAt,
      note: null,
    },
  });
}
