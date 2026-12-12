import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import {
  AttendanceEvent,
  AttendanceEventSource,
  AttendanceEventType,
  Prisma,
} from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { runSerializableWithRetry } from './hr-serializable-retry.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  CancelHrAttendanceDto,
  CorrectHrAttendanceDto,
} from './dto/hr-attendance.dto.js';
import { PunchResponseDto } from './dto/hr-clock.dto.js';
import {
  ATTENDANCE_CORRECTIONS_INCLUDE,
  ATTENDANCE_EVENT_ALREADY_CANCELLED,
  ATTENDANCE_EVENT_NOT_FOUND,
  deriveAttendanceState,
  assertNotInFuture,
  EFFECTIVE_ATTENDANCE_WHERE,
  findSequenceViolation,
  loadSequenceWindow,
  requireNote,
  sequenceInvalid,
  type SequenceEvent,
} from './hr-attendance-sequence.js';
import { mapAttendanceEvent } from './hr-attendance.service.js';
import { HrIdentityService } from './hr-identity.service.js';

function apiError(status: HttpStatus, code: string, message: string) {
  return new HttpException({ statusCode: status, code, message }, status);
}

/**
 * Append-only corrections of attendance events (AUT-1377, working-time records must stay traceable): the original
 * row is never edited. Cancel writes a marker row, correct writes a marker plus a replacement row with source
 * CORRECTION. Both check the whole run of effective events, not only the last one.
 */
@Injectable()
export class HrAttendanceCorrectionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly identity: HrIdentityService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async cancel(
    eventId: string,
    dto: CancelHrAttendanceDto,
  ): Promise<PunchResponseDto> {
    this.identity.assertOwnerAdmin();
    const reason = requireNote(dto.reason);
    return this.apply(eventId, reason, null);
  }

  async correct(
    eventId: string,
    dto: CorrectHrAttendanceDto,
  ): Promise<PunchResponseDto> {
    this.identity.assertOwnerAdmin();
    const reason = requireNote(dto.reason);
    let occurredAt: Date | undefined;
    if (dto.occurredAt) {
      occurredAt = new Date(dto.occurredAt);
      if (isNaN(occurredAt.getTime())) {
        throw apiError(
          HttpStatus.BAD_REQUEST,
          'HTTP_400',
          'Invalid occurredAt timestamp',
        );
      }
      assertNotInFuture(occurredAt);
    }
    return this.apply(eventId, reason, { type: dto.type, occurredAt });
  }

  private async apply(
    eventId: string,
    reason: string,
    replacement: {
      type?: AttendanceEventType;
      occurredAt?: Date;
    } | null,
  ): Promise<PunchResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();

    const done = await runSerializableWithRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          const original = await this.loadOriginal(tx, tenantId, eventId);
          const next = this.replacementOf(original, replacement);
          await this.assertSequence(tx, tenantId, original, next);

          await tx.attendanceEvent.create({
            data: this.row(original, reason, true),
          });
          if (!next) {
            return { employeeId: original.employee_id, eventId: original.id };
          }
          const replacementRow = await tx.attendanceEvent.create({
            data: {
              ...this.row(original, reason, false),
              type: next.type,
              occurred_at: next.occurredAt,
            },
          });
          return {
            employeeId: original.employee_id,
            eventId: replacementRow.id,
          };
        },
        { isolationLevel: 'Serializable' },
      ),
    );

    const [last, event] = await Promise.all([
      this.prisma.attendanceEvent.findFirst({
        where: {
          tenant_id: tenantId,
          employee_id: done.employeeId,
          ...EFFECTIVE_ATTENDANCE_WHERE,
        },
        orderBy: [{ occurred_at: 'desc' }, { createdAt: 'desc' }],
      }),
      this.prisma.attendanceEvent.findFirstOrThrow({
        where: { id: done.eventId, tenant_id: tenantId },
        include: ATTENDANCE_CORRECTIONS_INCLUDE,
      }),
    ]);
    return {
      state: deriveAttendanceState(last?.type),
      event: mapAttendanceEvent(event),
    };
  }

  private async loadOriginal(
    tx: Prisma.TransactionClient,
    tenantId: string,
    eventId: string,
  ) {
    const original = await tx.attendanceEvent.findFirst({
      where: { id: eventId, tenant_id: tenantId, voids_original: false },
      include: { corrections: { select: { voids_original: true } } },
    });
    if (!original) {
      throw apiError(
        HttpStatus.NOT_FOUND,
        ATTENDANCE_EVENT_NOT_FOUND,
        `Attendance event ${eventId} not found in this tenant`,
      );
    }
    if (original.corrections.some((c) => c.voids_original)) {
      throw apiError(
        HttpStatus.CONFLICT,
        ATTENDANCE_EVENT_ALREADY_CANCELLED,
        'Attendance event is already cancelled',
      );
    }
    return original;
  }

  private replacementOf(
    original: AttendanceEvent,
    replacement: { type?: AttendanceEventType; occurredAt?: Date } | null,
  ): SequenceEvent | null {
    if (!replacement) {
      return null;
    }
    return {
      type: replacement.type ?? original.type,
      occurredAt: replacement.occurredAt ?? original.occurred_at,
      createdAt: new Date(),
    };
  }

  /** The run of effective events after the change must stay valid, not only the last event. */
  private async assertSequence(
    tx: Prisma.TransactionClient,
    tenantId: string,
    original: AttendanceEvent,
    next: SequenceEvent | null,
  ): Promise<void> {
    const from = new Date(
      Math.min(
        original.occurred_at.getTime(),
        next?.occurredAt.getTime() ?? Infinity,
      ),
    );
    const window = await loadSequenceWindow(
      tx,
      tenantId,
      original.employee_id,
      from,
    );
    const remaining: SequenceEvent[] = window.filter(
      (e) => e.id !== original.id,
    );
    if (next) {
      remaining.push(next);
    }
    const violation = findSequenceViolation(remaining);
    if (violation) {
      throw sequenceInvalid(violation);
    }
  }

  private row(original: AttendanceEvent, reason: string, voids: boolean) {
    return {
      tenant_id: original.tenant_id,
      employee_id: original.employee_id,
      type: original.type,
      source: AttendanceEventSource.CORRECTION,
      occurred_at: original.occurred_at,
      note: reason,
      corrects_event_id: original.id,
      voids_original: voids,
    };
  }
}
