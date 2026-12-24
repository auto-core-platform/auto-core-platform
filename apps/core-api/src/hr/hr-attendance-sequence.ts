import { BadRequestException, HttpException, HttpStatus } from '@nestjs/common';
import { AttendanceEventType, Prisma } from '@prisma/client';
import type { AttendanceState } from './dto/hr-clock.dto.js';
import {
  findSettingsSite,
  type SettingsSiteClient,
} from '../site/settings-site.js';

export const ATTENDANCE_SEQUENCE_INVALID = 'ATTENDANCE_SEQUENCE_INVALID';
export const ATTENDANCE_NOTE_REQUIRED = 'ATTENDANCE_NOTE_REQUIRED';
export const ATTENDANCE_DAY_INVALID = 'ATTENDANCE_DAY_INVALID';
export const ATTENDANCE_EMPLOYEE_NOT_FOUND = 'ATTENDANCE_EMPLOYEE_NOT_FOUND';
export const ATTENDANCE_EVENT_NOT_FOUND = 'ATTENDANCE_EVENT_NOT_FOUND';
export const ATTENDANCE_EVENT_ALREADY_CANCELLED =
  'ATTENDANCE_EVENT_ALREADY_CANCELLED';
export const ATTENDANCE_PARTNER_MISMATCH = 'ATTENDANCE_PARTNER_MISMATCH';
export const ATTENDANCE_EVENT_ALREADY_CORRECTED =
  'ATTENDANCE_EVENT_ALREADY_CORRECTED';
/** AUT-2399: cancelling would leave a later entry without its partner; names that entry. */
export const ATTENDANCE_CANCEL_BREAKS_SEQUENCE =
  'ATTENDANCE_CANCEL_BREAKS_SEQUENCE';

/** AUT-2689: a past day must end with Gehen; only today may stay in Pause or Arzt. */
export const ATTENDANCE_DAY_NOT_CLOSED = 'ATTENDANCE_DAY_NOT_CLOSED';

/** AUT-2589: a shift (Kommen to Gehen) longer than 24 hours is rejected with 400. */
export const ATTENDANCE_SHIFT_TOO_LONG = 'ATTENDANCE_SHIFT_TOO_LONG';
export const ATTENDANCE_SHIFT_MAX_MS = 24 * 60 * 60 * 1000;
/** Shifts longer than this are flagged "Prüfen" (never blocked); env `ATTENDANCE_REVIEW_THRESHOLD_HOURS`. */
export const ATTENDANCE_REVIEW_DEFAULT_HOURS = 12;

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
  id?: string;
  type: AttendanceEventType;
  occurredAt: Date;
  createdAt?: Date;
};

/**
 * Checks a whole run of effective events: strictly increasing times and every step allowed by the state machine.
 * Returns the offending event or null when the run is valid.
 */
export function findSequenceViolation(
  events: SequenceEvent[],
): SequenceEvent | null {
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
      return event;
    }
    state = deriveAttendanceState(event.type);
    previous = event.occurredAt;
  }
  return null;
}

export function localDay(at: Date, timezone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}

/**
 * True when the open entry at `index` belongs to a normal night shift: a later Gehen closes it, or it is the latest
 * shift and still running, and it started less than 24 h (ATTENDANCE_SHIFT_MAX_MS) ago, e.g. Kommen 22:00, Pause 23:45,
 * Kommen 00:15, Gehen 06:00. A shift that never closes and started longer ago is a past day left open.
 */
function continuesOverMidnight(
  sorted: readonly SequenceEvent[],
  index: number,
  now: Date,
  removedClockOuts: readonly Date[],
): boolean {
  let start = index;
  while (
    start > 0 &&
    sorted[start - 1].type !== AttendanceEventType.CLOCK_OUT
  ) {
    start -= 1;
  }
  const startMs = sorted[start].occurredAt.getTime();
  const end = sorted
    .slice(index + 1)
    .find((e) => e.type === AttendanceEventType.CLOCK_OUT);
  // The change itself removed the Gehen that closed this run: it did not run on, it was opened.
  if (!end && removedClockOuts.some((t) => t.getTime() >= startMs)) {
    return false;
  }
  return (
    (end ? end.occurredAt.getTime() : now.getTime()) - startMs <=
    ATTENDANCE_SHIFT_MAX_MS
  );
}

/**
 * 409 ATTENDANCE_DAY_NOT_CLOSED (AUT-2689) when a past day (before today in the tenant time zone) that the change
 * touched (`touchedAt`: new, replaced or removed entries) does not end with Gehen. Later entries of other days do not
 * hide it. A day may end with Kommen, Pause or Arzt only when the shift continues over midnight and a Gehen closes
 * it (or a still running shift) within 24 hours. A run whose Gehen the change itself removed is never "still running". Today may stay open:
 * a running shift is never rejected. Past days the change does not touch never block.
 */
export function assertPastDayClosed(
  events: readonly SequenceEvent[],
  change: { touchedAt: readonly Date[]; removedClockOuts: readonly Date[] },
  timezone: string,
  now: Date = new Date(),
): void {
  const { touchedAt, removedClockOuts } = change;
  const sorted = [...events].sort(
    (a, b) =>
      a.occurredAt.getTime() - b.occurredAt.getTime() ||
      (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0),
  );
  const today = localDay(now, timezone);
  const pastDays = new Set(
    touchedAt.map((t) => localDay(t, timezone)).filter((d) => d < today),
  );
  const open = [...pastDays].some((day) => {
    const index = sorted.findLastIndex(
      (e) => localDay(e.occurredAt, timezone) === day,
    );
    if (index < 0) return false;
    return (
      sorted[index].type !== AttendanceEventType.CLOCK_OUT &&
      !continuesOverMidnight(sorted, index, now, removedClockOuts)
    );
  });
  if (!open) {
    return;
  }
  throw new HttpException(
    {
      statusCode: HttpStatus.CONFLICT,
      code: ATTENDANCE_DAY_NOT_CLOSED,
      message: 'Der Tag muss mit Gehen enden.',
    },
    HttpStatus.CONFLICT,
  );
}

/** "dd.MM. HH:mm" in the tenant time zone, for error texts that name an entry. */
export function formatConflictTime(at: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat('de-AT', {
    timeZone: timezone,
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('day')}.${get('month')}. ${get('hour')}:${get('minute')}`;
}

/**
 * 409 that names the entry that does not fit (AUT-2399): `conflictingEventId` (empty for an entry that is not
 * saved yet), `conflictingType` and `conflictingAt`. `cancel` picks the cancel-specific code and text.
 */
export function sequenceInvalid(
  conflict: SequenceEvent,
  timezone: string,
  cancel = false,
): HttpException {
  const code = cancel
    ? ATTENDANCE_CANCEL_BREAKS_SEQUENCE
    : ATTENDANCE_SEQUENCE_INVALID;
  return new HttpException(
    {
      statusCode: HttpStatus.CONFLICT,
      code,
      message: `Attendance event ${conflict.type} does not fit the sequence of the day`,
      conflictingEventId: conflict.id ?? '',
      conflictingType: conflict.type,
      conflictingAt: formatConflictTime(conflict.occurredAt, timezone),
    },
    HttpStatus.CONFLICT,
  );
}

/**
 * The entry that belongs to `eventId` and should go with it when cancelling a whole pair (AUT-2399): Gehen takes its
 * Kommen, a Pause or Arzt takes the Kommen that ends it, a Kommen takes the Pause/Arzt before it or else the Gehen
 * after it. `window` is ordered by time. Null when there is no clear partner.
 */
export function findCancelPartner<
  T extends { id: string; type: AttendanceEventType },
>(window: T[], eventId: string): T | null {
  const i = window.findIndex((e) => e.id === eventId);
  if (i < 0) {
    return null;
  }
  const { type } = window[i];
  const prev = window[i - 1];
  const next = window[i + 1];
  const Type = AttendanceEventType;
  if (type === Type.CLOCK_OUT) {
    return prev?.type === Type.CLOCK_IN ? prev : null;
  }
  if (type === Type.PAUSE || type === Type.DOCTOR) {
    return next?.type === Type.CLOCK_IN ? next : null;
  }
  if (prev && (prev.type === Type.PAUSE || prev.type === Type.DOCTOR)) {
    return prev;
  }
  return next?.type === Type.CLOCK_OUT ? next : null;
}

export async function loadAttendanceTimezone(
  client: SettingsSiteClient,
  tenantId: string,
  employeeId?: string,
): Promise<string> {
  const site = await findSettingsSite(client, tenantId, { employeeId });
  return site?.timezone || 'Europe/Vienna';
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

/** Strict `YYYY-MM-DD` that is a real calendar day; anything else is a coded 400. */
export function requireValidDay(day: unknown): string {
  if (typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)) {
    const d = new Date(`${day}T00:00:00Z`);
    if (!isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day) {
      return day;
    }
  }
  throw new HttpException(
    {
      statusCode: HttpStatus.BAD_REQUEST,
      code: ATTENDANCE_DAY_INVALID,
      message: 'day must be a real date in YYYY-MM-DD format',
    },
    HttpStatus.BAD_REQUEST,
  );
}

export function employeeNotFound(employeeId: string): HttpException {
  return new HttpException(
    {
      statusCode: HttpStatus.NOT_FOUND,
      code: ATTENDANCE_EMPLOYEE_NOT_FOUND,
      message: `Employee ${employeeId} not found in this tenant`,
    },
    HttpStatus.NOT_FOUND,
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

export function attendanceReviewThresholdMs(
  raw: string | undefined = process.env.ATTENDANCE_REVIEW_THRESHOLD_HOURS,
): number {
  const hours = Number((raw ?? '').trim());
  return (
    (raw && Number.isFinite(hours) && hours > 0
      ? hours
      : ATTENDANCE_REVIEW_DEFAULT_HOURS) * 3_600_000
  );
}

export type ShiftSpan = { start: SequenceEvent; end: SequenceEvent };

/** Closed shifts of a run of events: first CLOCK_IN after being clocked out until the CLOCK_OUT that ends it. */
export function findShiftSpans(events: readonly SequenceEvent[]): ShiftSpan[] {
  const sorted = [...events].sort(
    (a, b) => a.occurredAt.getTime() - b.occurredAt.getTime(),
  );
  const spans: ShiftSpan[] = [];
  let start: SequenceEvent | null = null;
  for (const event of sorted) {
    if (event.type === AttendanceEventType.CLOCK_IN) {
      start ??= event;
    } else if (event.type === AttendanceEventType.CLOCK_OUT) {
      if (start) spans.push({ start, end: event });
      start = null;
    }
  }
  return spans;
}

export function spanMs(span: ShiftSpan): number {
  return span.end.occurredAt.getTime() - span.start.occurredAt.getTime();
}

/**
 * 400 ATTENDANCE_SHIFT_TOO_LONG when a closed shift over 24 hours contains one of the `touchedAt` instants (the
 * new or replaced entry, or an entry that was removed). Older long shifts stay untouched and do not block edits
 * elsewhere in the run.
 */
export function assertShiftsNotTooLong(
  events: readonly SequenceEvent[],
  touchedAt: readonly Date[],
): void {
  const tooLong = findShiftSpans(events).some(
    (span) =>
      spanMs(span) > ATTENDANCE_SHIFT_MAX_MS &&
      touchedAt.some(
        (t) =>
          t.getTime() >= span.start.occurredAt.getTime() &&
          t.getTime() <= span.end.occurredAt.getTime(),
      ),
  );
  if (tooLong) {
    throw new HttpException(
      {
        statusCode: HttpStatus.BAD_REQUEST,
        code: ATTENDANCE_SHIFT_TOO_LONG,
        message: 'A shift must not exceed 24 hours',
        field: 'occurredAt',
      },
      HttpStatus.BAD_REQUEST,
    );
  }
}

/** Ids of the entries of every shift over the review threshold (the flag never blocks saving). */
export function reviewFlaggedIds(
  events: readonly SequenceEvent[],
  thresholdMs: number = attendanceReviewThresholdMs(),
): Set<string> {
  const ids = new Set<string>();
  for (const span of findShiftSpans(events)) {
    if (spanMs(span) > thresholdMs) {
      ids.add(span.start.id ?? '');
      ids.add(span.end.id ?? '');
    }
  }
  return ids;
}

type SummaryClient = {
  attendanceEvent: Pick<
    Prisma.AttendanceEventDelegate,
    'findFirst' | 'findMany'
  >;
};

/**
 * Effective events for the day summary of [dayStart, dayEnd): the last one before the day (carry-in), those inside
 * and the first one after, so a shift over midnight is cut at the day borders instead of dropped.
 */
export async function loadSummaryEvents(
  client: SummaryClient,
  tenantId: string,
  employeeId: string,
  dayStart: Date,
  dayEnd: Date,
): Promise<{ type: AttendanceEventType; occurredAt: Date }[]> {
  const base = { tenant_id: tenantId, employee_id: employeeId };
  const order = [
    { occurred_at: 'asc' as const },
    { createdAt: 'asc' as const },
  ];
  const select = { type: true, occurred_at: true };
  const [before, inside, after] = await Promise.all([
    client.attendanceEvent.findFirst({
      where: {
        ...base,
        occurred_at: { lt: dayStart },
        ...EFFECTIVE_ATTENDANCE_WHERE,
      },
      orderBy: [{ occurred_at: 'desc' }, { createdAt: 'desc' }],
      select,
    }),
    client.attendanceEvent.findMany({
      where: {
        ...base,
        occurred_at: { gte: dayStart, lt: dayEnd },
        ...EFFECTIVE_ATTENDANCE_WHERE,
      },
      orderBy: order,
      select,
    }),
    client.attendanceEvent.findFirst({
      where: {
        ...base,
        occurred_at: { gte: dayEnd },
        ...EFFECTIVE_ATTENDANCE_WHERE,
      },
      orderBy: order,
      select,
    }),
  ]);
  return [before, ...inside, after].flatMap((e) =>
    e ? [{ type: e.type, occurredAt: e.occurred_at }] : [],
  );
}
