import { BadRequestException, HttpException, HttpStatus } from '@nestjs/common';
import { AttendanceEventType, Prisma } from '@prisma/client';
import type { AttendanceState } from './dto/hr-clock.dto.js';

export const ATTENDANCE_SEQUENCE_INVALID = 'ATTENDANCE_SEQUENCE_INVALID';
export const ATTENDANCE_NOTE_REQUIRED = 'ATTENDANCE_NOTE_REQUIRED';
export const ATTENDANCE_EVENT_NOT_FOUND = 'ATTENDANCE_EVENT_NOT_FOUND';
export const ATTENDANCE_EVENT_ALREADY_CANCELLED =
  'ATTENDANCE_EVENT_ALREADY_CANCELLED';

/** Tolerance for clock skew between the client and the server. */
export const ATTENDANCE_FUTURE_TOLERANCE_MS = 2 * 60 * 1000;
export const ATTENDANCE_OCCURRED_AT_IN_FUTURE =
  'HR_ATTENDANCE_OCCURRED_AT_IN_FUTURE';

export function assertNotInFuture(
  occurredAt: Date,
  now: Date = new Date(),
): void {
  if (occurredAt.getTime() > now.getTime() + ATTENDANCE_FUTURE_TOLERANCE_MS) {
    throw new BadRequestException({
      code: ATTENDANCE_OCCURRED_AT_IN_FUTURE,
      message: 'occurredAt must not be in the future',
    });
  }
}

export const ALLOWED_NEXT: Record<AttendanceState, AttendanceEventType[]> = {
  CLOCKED_OUT: [AttendanceEventType.CLOCK_IN],
  CLOCKED_IN: [
    AttendanceEventType.PAUSE,
    AttendanceEventType.DOCTOR,
    AttendanceEventType.CLOCK_OUT,
  ],
  PAUSED: [AttendanceEventType.CLOCK_IN, AttendanceEventType.CLOCK_OUT],
  AT_DOCTOR: [AttendanceEventType.CLOCK_IN, AttendanceEventType.CLOCK_OUT],
};

export function deriveAttendanceState(
  lastEventType?: AttendanceEventType | null,
): AttendanceState {
  if (!lastEventType || lastEventType === AttendanceEventType.CLOCK_OUT) {
    return 'CLOCKED_OUT';
  }
  if (lastEventType === AttendanceEventType.CLOCK_IN) {
    return 'CLOCKED_IN';
  }
  if (lastEventType === AttendanceEventType.PAUSE) {
    return 'PAUSED';
  }
  if (lastEventType === AttendanceEventType.DOCTOR) {
    return 'AT_DOCTOR';
  }
  return 'CLOCKED_OUT';
}

/**
 * Prisma filter for the events that count: a row is effective unless it is a cancel marker or a cancel marker
 * points at it. Replacement rows (source CORRECTION) are effective like any other row.
 */
export const EFFECTIVE_ATTENDANCE_WHERE: Prisma.AttendanceEventWhereInput = {
  voids_original: false,
  corrections: { none: { voids_original: true } },
};

export const ATTENDANCE_CORRECTIONS_INCLUDE = {
  corrections: {
    select: { voids_original: true, note: true, createdAt: true },
  },
} satisfies Prisma.AttendanceEventInclude;

export type SequenceEvent = {
  type: AttendanceEventType;
  occurredAt: Date;
  createdAt?: Date;
};

/**
 * Checks a whole run of effective events: strictly increasing times and every step allowed by the state machine.
 * Returns the offending event type or null when the run is valid.
 */
export function findSequenceViolation(
  events: SequenceEvent[],
): AttendanceEventType | null {
  const sorted = [...events].sort(
    (a, b) =>
      a.occurredAt.getTime() - b.occurredAt.getTime() ||
      (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0),
  );
  let state: AttendanceState = 'CLOCKED_OUT';
  let previous: Date | null = null;
  for (const event of sorted) {
    const tied = previous && event.occurredAt.getTime() <= previous.getTime();
    if (tied || !ALLOWED_NEXT[state].includes(event.type)) {
      return event.type;
    }
    state = deriveAttendanceState(event.type);
    previous = event.occurredAt;
  }
  return null;
}

export function sequenceInvalid(type: AttendanceEventType): HttpException {
  return new HttpException(
    {
      statusCode: HttpStatus.CONFLICT,
      code: ATTENDANCE_SEQUENCE_INVALID,
      message: `Attendance event ${type} does not fit the sequence of the day`,
    },
    HttpStatus.CONFLICT,
  );
}

export function noteRequired(): HttpException {
  return new HttpException(
    {
      statusCode: HttpStatus.BAD_REQUEST,
      code: ATTENDANCE_NOTE_REQUIRED,
      message: 'A note is required for manual attendance entries',
    },
    HttpStatus.BAD_REQUEST,
  );
}

export function requireNote(note: string | null | undefined): string {
  const trimmed = (note ?? '').trim();
  if (!trimmed) {
    throw noteRequired();
  }
  return trimmed;
}

type WindowClient = {
  attendanceEvent: Pick<
    Prisma.AttendanceEventDelegate,
    'findFirst' | 'findMany'
  >;
};

/**
 * Effective events of one employee from the last CLOCK_OUT before `from` (exclusive) onwards: a clean anchor, because
 * every shift starts in CLOCKED_OUT after a CLOCK_OUT. Checking this window covers the whole run a change can touch.
 */
export async function loadSequenceWindow(
  tx: WindowClient,
  tenantId: string,
  employeeId: string,
  from: Date,
): Promise<
  { id: string; type: AttendanceEventType; occurredAt: Date; createdAt: Date }[]
> {
  const anchor = await tx.attendanceEvent.findFirst({
    where: {
      tenant_id: tenantId,
      employee_id: employeeId,
      type: AttendanceEventType.CLOCK_OUT,
      occurred_at: { lt: from },
      ...EFFECTIVE_ATTENDANCE_WHERE,
    },
    orderBy: [{ occurred_at: 'desc' }, { createdAt: 'desc' }],
    select: { occurred_at: true },
  });
  const rows = await tx.attendanceEvent.findMany({
    where: {
      tenant_id: tenantId,
      employee_id: employeeId,
      ...(anchor ? { occurred_at: { gt: anchor.occurred_at } } : {}),
      ...EFFECTIVE_ATTENDANCE_WHERE,
    },
    orderBy: [{ occurred_at: 'asc' }, { createdAt: 'asc' }],
    select: { id: true, type: true, occurred_at: true, createdAt: true },
  });
  return rows.map((r) => ({
    id: r.id,
    type: r.type,
    occurredAt: r.occurred_at,
    createdAt: r.createdAt,
  }));
}
