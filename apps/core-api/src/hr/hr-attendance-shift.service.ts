import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import {
  AttendanceEventSource,
  AttendanceEventType,
  AuditLogAction,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateHrAttendanceShiftDto } from './dto/hr-attendance.dto.js';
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
} from './hr-attendance-sequence.js';
import { mapAttendanceEvent } from './hr-attendance.service.js';
import { HrIdentityService } from './hr-identity.service.js';
import { runSerializableWithRetry } from './hr-serializable-retry.js';

export const ATTENDANCE_SHIFT_INVALID = 'ATTENDANCE_SHIFT_INVALID';
export const ATTENDANCE_SHIFT_TOO_LONG = 'ATTENDANCE_SHIFT_TOO_LONG';
/** A shift longer than 24 hours is rejected hard (AUT-2399). */
export const ATTENDANCE_SHIFT_MAX_MS = 24 * 60 * 60 * 1000;

function badRequest(code: string, message: string) {
  return new HttpException(
    { statusCode: HttpStatus.BAD_REQUEST, code, message },
    HttpStatus.BAD_REQUEST,
  );
}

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
  const events: { type: AttendanceEventType; occurredAt: Date }[] = [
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
  ) {}

  async createShift(
    dto: CreateHrAttendanceShiftDto,
  ): Promise<PunchResponseDto> {
    this.identity.assertOwnerAdmin();
    const note = requireNote(dto.note);
    const events = shiftEvents(dto);
    const tenantId = await this.tenantContext.getTenantId();

    const employee = await this.prisma.employee.findFirst({
      where: { id: dto.employeeId, tenant_id: tenantId, is_active: true },
      select: { id: true },
    });
    if (!employee) {
      throw new HttpException(
        {
          statusCode: HttpStatus.NOT_FOUND,
          code: 'HTTP_404',
          message: `Active employee ${dto.employeeId} not found in this tenant`,
        },
        HttpStatus.NOT_FOUND,
      );
    }

    const createdIds = await runSerializableWithRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          const window = await loadSequenceWindow(
            tx,
            tenantId,
            dto.employeeId,
            events[0].occurredAt,
          );
          const now = new Date();
          const added: SequenceEvent[] = events.map((e) => ({
            ...e,
            createdAt: now,
          }));
          const violation = findSequenceViolation([...window, ...added]);
          if (violation) {
            throw sequenceInvalid(
              violation,
              await loadAttendanceTimezone(tx, tenantId),
            );
          }
          const ids: string[] = [];
          for (const event of events) {
            const row = await tx.attendanceEvent.create({
              data: {
                tenant_id: tenantId,
                employee_id: dto.employeeId,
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
                source: 'ATTENDANCE_SHIFT_CREATE',
                before: null,
                after: {
                  type: event.type,
                  occurred_at: event.occurredAt.toISOString(),
                  employee_id: dto.employeeId,
                  reason: note,
                },
              },
              tx,
            );
          }
          return ids;
        },
        { isolationLevel: 'Serializable' },
      ),
    );

    const [last, event] = await Promise.all([
      this.prisma.attendanceEvent.findFirst({
        where: {
          tenant_id: tenantId,
          employee_id: dto.employeeId,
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
