import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import {
  AttendanceEventSource,
  AttendanceEventType,
  AuditLogAction,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  CreateHrAttendanceBreakDto,
  CreateHrAttendanceShiftDto,
} from './dto/hr-attendance.dto.js';
import { PunchResponseDto } from './dto/hr-clock.dto.js';
import {
  ATTENDANCE_CORRECTIONS_INCLUDE,
  assertNotInFuture,
  deriveAttendanceState,
  findSequenceViolation,
  loadAttendanceTimezone,
  loadSequenceWindow,
  requireNote,
  sequenceInvalid,
  type SequenceEvent,
  ATTENDANCE_SHIFT_MAX_MS,
  ATTENDANCE_SHIFT_TOO_LONG,
} from './hr-attendance-sequence.js';
import { mapAttendanceEvent } from './hr-attendance.service.js';
import { HrIdentityService } from './hr-identity.service.js';
import { HrSiteScopeService } from './hr-site-scope.service.js';
import { runSerializableWithRetry } from './hr-serializable-retry.js';
import { lockEmployeeAttendance } from './hr-attendance-lock.js';

export const ATTENDANCE_SHIFT_INVALID = 'ATTENDANCE_SHIFT_INVALID';

function badRequest(code: string, message: string) {
  return new HttpException(
    { statusCode: HttpStatus.BAD_REQUEST, code, message },
    HttpStatus.BAD_REQUEST,
  );
}

type NewEvent = { type: AttendanceEventType; occurredAt: Date };

function parseInstant(value: string): Date {
  const date = new Date(value);
  if (isNaN(date.getTime())) {
    throw badRequest('HTTP_400', 'Invalid timestamp');
  }
  assertNotInFuture(date);
  return date;
}

/** Kommen, (Pause + Kommen)*, Gehen as one list; the sequence check runs on the end state. */
function shiftEvents(dto: CreateHrAttendanceShiftDto) {
  const clockIn = parseInstant(dto.clockInAt);
  const clockOut = parseInstant(dto.clockOutAt);
  if (clockOut.getTime() <= clockIn.getTime()) {
    throw badRequest(
      ATTENDANCE_SHIFT_INVALID,
      'clockOutAt must be after clockInAt',
    );
  }
  if (clockOut.getTime() - clockIn.getTime() > ATTENDANCE_SHIFT_MAX_MS) {
    throw badRequest(
      ATTENDANCE_SHIFT_TOO_LONG,
      'A shift must not exceed 24 hours',
    );
  }
  const events: NewEvent[] = [
    { type: AttendanceEventType.CLOCK_IN, occurredAt: clockIn },
  ];
  let cursor = clockIn.getTime();
  const breaks = [...(dto.breaks ?? [])].sort(
    (a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime(),
  );
  for (const pause of breaks) {
    const start = parseInstant(pause.startAt);
    const end = parseInstant(pause.endAt);
    if (
      start.getTime() <= cursor ||
      end.getTime() <= start.getTime() ||
      end.getTime() >= clockOut.getTime()
    ) {
      throw badRequest(
        ATTENDANCE_SHIFT_INVALID,
        'Breaks must lie inside the shift and not overlap',
      );
    }
    events.push(
      { type: AttendanceEventType.PAUSE, occurredAt: start },
      { type: AttendanceEventType.CLOCK_IN, occurredAt: end },
    );
    cursor = end.getTime();
  }
  events.push({ type: AttendanceEventType.CLOCK_OUT, occurredAt: clockOut });
  return events;
}

/** Pause plus the Kommen that ends it (AUT-3006). */
function breakEvents(dto: CreateHrAttendanceBreakDto): [NewEvent, NewEvent] {
  const start = parseInstant(dto.startAt);
  const end = parseInstant(dto.endAt);
  if (end.getTime() <= start.getTime()) {
    throw badRequest(ATTENDANCE_SHIFT_INVALID, 'endAt must be after startAt');
  }
  return [
    { type: AttendanceEventType.PAUSE, occurredAt: start },
    { type: AttendanceEventType.CLOCK_IN, occurredAt: end },
  ];
}

/**
 * Adds a whole shift (AUT-2399): the single-step punch cannot fill a gap before a later shift, because Kommen alone
 * or Gehen alone never fits. Both events (plus breaks) are written in one transaction and the sequence is checked
 * on the end state. Every event gets an audit entry with the reason.
 */
@Injectable()
export class HrAttendanceShiftService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly identity: HrIdentityService,
    private readonly tenantContext: TenantContextService,
    private readonly audit: AuditService,
    private readonly siteScope: HrSiteScopeService,
  ) {}

  async createShift(
    dto: CreateHrAttendanceShiftDto,
  ): Promise<PunchResponseDto> {
    this.identity.assertOwnerAdmin();
    const note = requireNote(dto.note);
    const events = shiftEvents(dto);
    return this.writeEvents({
      employeeId: dto.employeeId,
      events,
      note,
      auditSource: 'ATTENDANCE_SHIFT_CREATE',
    });
  }

  /**
   * Adds a forgotten break inside an existing shift in one step, so the time after it never counts as break
   * (AUT-3006). No existing entry may lie within the break.
   */
  async createBreak(
    dto: CreateHrAttendanceBreakDto,
  ): Promise<PunchResponseDto> {
    this.identity.assertOwnerAdmin();
    const note = requireNote(dto.note);
    const events = breakEvents(dto);
    return this.writeEvents({
      employeeId: dto.employeeId,
      events,
      note,
      auditSource: 'ATTENDANCE_BREAK_CREATE',
      exclusive: { from: events[0].occurredAt, to: events[1].occurredAt },
    });
  }

  /** All entries or none: the sequence is checked on the end state inside one transaction under the employee lock. */
  private async writeEvents({
    employeeId,
    events,
    note,
    auditSource,
    exclusive,
  }: {
    employeeId: string;
    events: NewEvent[];
    note: string;
    auditSource: string;
    /** A range no existing entry may fall into. */
    exclusive?: { from: Date; to: Date };
  }): Promise<PunchResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();

    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, tenant_id: tenantId },
      select: { id: true },
    });
    const notFound = () =>
      new HttpException(
        {
          statusCode: HttpStatus.NOT_FOUND,
          code: 'HTTP_404',
          message: `Employee ${employeeId} not found in this tenant`,
        },
        HttpStatus.NOT_FOUND,
      );
    if (!employee) throw notFound();
    await this.siteScope.assertEmployee(employeeId, notFound);

    const createdIds = await runSerializableWithRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          await lockEmployeeAttendance(tx, tenantId, employeeId);
          const window = await loadSequenceWindow(
            tx,
            tenantId,
            employeeId,
            events[0].occurredAt,
          );
          const now = new Date();
          const added: SequenceEvent[] = events.map((e) => ({
            ...e,
            createdAt: now,
          }));
          const overlapping =
            exclusive &&
            window.find(
              (e) =>
                e.occurredAt >= exclusive.from && e.occurredAt <= exclusive.to,
            );
          const violation =
            overlapping ?? findSequenceViolation([...window, ...added]);
          if (violation) {
            throw sequenceInvalid(
              violation,
              await loadAttendanceTimezone(tx, tenantId, employeeId),
            );
          }
          const ids: string[] = [];
          for (const event of events) {
            const row = await tx.attendanceEvent.create({
              data: {
                tenant_id: tenantId,
                employee_id: employeeId,
                type: event.type,
                source: AttendanceEventSource.MANAGER,
                occurred_at: event.occurredAt,
                note,
              },
            });
            ids.push(row.id);
            await this.audit.recordTenantMutation(
              {
                entityType: 'AttendanceEvent',
                entityId: row.id,
                action: AuditLogAction.CREATE,
                source: auditSource,
                before: null,
                after: {
                  type: event.type,
                  occurred_at: event.occurredAt.toISOString(),
                  employee_id: employeeId,
                  reason: note,
                },
              },
              tx,
            );
          }
          return ids;
        },
        { isolationLevel: 'ReadCommitted' },
      ),
    );

    const [last, event] = await Promise.all([
      this.prisma.attendanceEvent.findFirst({
        where: {
          tenant_id: tenantId,
          employee_id: employeeId,
          voids_original: false,
          corrections: { none: { voids_original: true } },
        },
        orderBy: [{ occurred_at: 'desc' }, { createdAt: 'desc' }],
      }),
      this.prisma.attendanceEvent.findFirstOrThrow({
        where: { id: createdIds[createdIds.length - 1], tenant_id: tenantId },
        include: ATTENDANCE_CORRECTIONS_INCLUDE,
      }),
    ]);
    return {
      state: deriveAttendanceState(last?.type),
      event: mapAttendanceEvent(event),
    };
  }
}
