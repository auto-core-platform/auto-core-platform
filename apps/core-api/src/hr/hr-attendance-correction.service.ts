import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import {
  AttendanceEvent,
  AttendanceEventSource,
  AttendanceEventType,
  AuditLogAction,
  Prisma,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { runSerializableWithRetry } from './hr-serializable-retry.js';
import { lockAttendanceOfEvent } from './hr-attendance-lock.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  CancelHrAttendanceDto,
  CorrectHrAttendanceDto,
} from './dto/hr-attendance.dto.js';
import { PunchResponseDto } from './dto/hr-clock.dto.js';
import {
  ATTENDANCE_CORRECTIONS_INCLUDE,
  ATTENDANCE_EVENT_ALREADY_CANCELLED,
  ATTENDANCE_EVENT_ALREADY_CORRECTED,
  ATTENDANCE_EVENT_NOT_FOUND,
  ATTENDANCE_PARTNER_MISMATCH,
  deriveAttendanceState,
  assertNotInFuture,
  assertPastDayClosed,
  assertShiftsNotTooLong,
  EFFECTIVE_ATTENDANCE_WHERE,
  findCancelPartner,
  findSequenceViolation,
  findShiftSpans,
  loadAttendanceTimezone,
  loadSequenceWindow,
  reviewFlaggedIds,
  requireNote,
  sequenceInvalid,
  type SequenceEvent,
} from './hr-attendance-sequence.js';
import { shortenAutoClosedLaborEntries } from './hr-attendance-correction.labor.js';
import {
  closeOpenLaborEntries,
  emitPausedTasks,
  toPausedTaskDtos,
  type PausedTaskWithSite,
} from './hr-attendance-labor.js';
import { mapAttendanceEvent } from './hr-attendance.service.js';
import { HrIdentityService } from './hr-identity.service.js';
import {
  HrSiteScopeService,
  type EmployeeIdFilter,
} from './hr-site-scope.service.js';

function apiError(status: HttpStatus, code: string, message: string) {
  return new HttpException({ statusCode: status, code, message }, status);
}

/** True when a plain cancel marker exists and no replacement row (a correction). */
function isCancelledOnly(event: {
  corrections: { voids_original: boolean }[];
}): boolean {
  return (
    event.corrections.some((c) => c.voids_original) &&
    !event.corrections.some((c) => !c.voids_original)
  );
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
    private readonly audit: AuditService,
    private readonly realtime: DashboardRealtimeService,
    private readonly siteScope: HrSiteScopeService,
  ) {}

  async cancel(
    eventId: string,
    dto: CancelHrAttendanceDto,
  ): Promise<PunchResponseDto> {
    this.identity.assertOwnerAdmin();
    const reason = requireNote(dto.reason);
    return this.apply(
      eventId,
      reason,
      null,
      dto.withPartner === true ? { expectedId: dto.partnerEventId } : null,
    );
  }

  /** `inTx` runs inside the correction transaction, so a caller's own change commits or rolls back with it. */
  async correct(
    eventId: string,
    dto: CorrectHrAttendanceDto,
    inTx?: (tx: Prisma.TransactionClient) => Promise<void>,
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
    return this.apply(
      eventId,
      reason,
      { type: dto.type, occurredAt },
      null,
      inTx,
    );
  }

  /**
   * AUT-3012 "Stimmt so": marks every flagged entry of the shift of `eventId` as checked (who, when), so it leaves the
   * review list. Type, time, source and note stay unchanged; confirming again writes nothing.
   */
  async confirmReview(eventId: string): Promise<PunchResponseDto> {
    this.identity.assertOwnerAdmin();
    const tenantId = await this.tenantContext.getTenantId();
    const userId = this.tenantContext.getAuthenticatedUser()?.userId ?? null;
    const visible = await this.siteScope.employeeFilter();

    const employeeId = await runSerializableWithRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          const original = await this.loadOriginal(
            tx,
            tenantId,
            eventId,
            visible,
          );
          await this.confirmShift(tx, original, userId);
          return original.employee_id;
        },
        { isolationLevel: 'Serializable' },
      ),
    );

    const [last, event] = await Promise.all([
      this.prisma.attendanceEvent.findFirst({
        where: {
          tenant_id: tenantId,
          employee_id: employeeId,
          ...EFFECTIVE_ATTENDANCE_WHERE,
        },
        orderBy: [{ occurred_at: 'desc' }, { createdAt: 'desc' }],
      }),
      this.prisma.attendanceEvent.findFirstOrThrow({
        where: { id: eventId, tenant_id: tenantId },
        include: ATTENDANCE_CORRECTIONS_INCLUDE,
      }),
    ]);
    return {
      state: deriveAttendanceState(last?.type),
      event: mapAttendanceEvent(event),
    };
  }

  /** A long shift flags its Kommen and its Gehen, so both are confirmed together. */
  private async confirmShift(
    tx: Prisma.TransactionClient,
    original: AttendanceEvent,
    userId: string | null,
  ): Promise<void> {
    const { tenant_id: tenantId } = original;
    const window = await loadSequenceWindow(
      tx,
      tenantId,
      original.employee_id,
      original.occurred_at,
    );
    const span = findShiftSpans(window).find(
      ({ start, end }) =>
        start.occurredAt <= original.occurred_at &&
        original.occurred_at <= end.occurredAt,
    );
    const rows = await tx.attendanceEvent.findMany({
      where: {
        tenant_id: tenantId,
        id: {
          in: span ? [span.start.id!, span.end.id!] : [original.id],
        },
      },
      include: ATTENDANCE_CORRECTIONS_INCLUDE,
    });
    const longShift = reviewFlaggedIds(window);
    const open = rows.filter(
      (row) => mapAttendanceEvent(row, longShift.has(row.id)).needsReview,
    );
    const confirmedAt = new Date();
    for (const row of open) {
      await tx.attendanceEvent.update({
        where: { id: row.id, tenant_id: tenantId },
        data: {
          review_confirmed_at: confirmedAt,
          review_confirmed_by_user_id: userId,
        },
      });
      await this.audit.recordTenantMutation(
        {
          entityType: 'AttendanceEvent',
          entityId: row.id,
          action: AuditLogAction.UPDATE,
          source: 'ATTENDANCE_REVIEW_CONFIRM',
          before: { review_confirmed_at: null },
          after: {
            review_confirmed_at: confirmedAt.toISOString(),
            review_confirmed_by_user_id: userId,
            employee_id: row.employee_id,
            type: row.type,
            occurred_at: row.occurred_at.toISOString(),
          },
        },
        tx,
      );
    }
  }

  private async apply(
    eventId: string,
    reason: string,
    replacement: {
      type?: AttendanceEventType;
      occurredAt?: Date;
    } | null,
    partnerRequest: { expectedId?: string } | null,
    inTx?: (tx: Prisma.TransactionClient) => Promise<void>,
  ): Promise<PunchResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const visible = await this.siteScope.employeeFilter();

    let pausedTasks: PausedTaskWithSite[] = [];
    const done = await runSerializableWithRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          await lockAttendanceOfEvent(tx, tenantId, eventId);
          await inTx?.(tx);
          pausedTasks = [];
          const original = await this.loadOriginal(
            tx,
            tenantId,
            eventId,
            visible,
            replacement === null,
          );
          if (isCancelledOnly(original)) {
            // Repeated cancel is idempotent (AUT-2690): same answer as the first cancel, nothing written.
            return {
              employeeId: original.employee_id,
              eventId: original.id,
              longShift: false,
            };
          }
          const partner = partnerRequest
            ? await this.loadPartner(
                tx,
                tenantId,
                original,
                partnerRequest.expectedId,
              )
            : null;
          const removed = partner ? [original, partner] : [original];
          const next = this.replacementOf(original, replacement);
          const remaining = await this.assertSequence(
            tx,
            tenantId,
            removed,
            next,
          );

          // AUT-3000: not clocked in any more after the change, so no order time may keep running.
          pausedTasks = await this.stopLaborIfNotClockedIn(
            tx,
            tenantId,
            original,
            remaining,
          );

          const replacementId = await this.writeRows(
            tx,
            { original, removed, next },
            reason,
          );
          for (const event of removed) {
            await this.recordAudit(
              tx,
              event,
              reason,
              event === original ? next : null,
              replacementId,
            );
          }
          return {
            employeeId: original.employee_id,
            eventId: replacementId ?? original.id,
            longShift:
              replacementId !== null &&
              reviewFlaggedIds(
                remaining.map((e) =>
                  e === next ? { ...e, id: replacementId } : e,
                ),
              ).has(replacementId),
          };
        },
        { isolationLevel: 'ReadCommitted' },
      ),
    );

    emitPausedTasks(this.realtime, tenantId, pausedTasks);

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
      event: mapAttendanceEvent(event, done.longShift),
      ...(pausedTasks.length > 0
        ? { pausedTasks: toPausedTaskDtos(pausedTasks) }
        : {}),
    };
  }

  /** Marker rows for everything removed, plus the replacement row (and the task-time shortening) of a correction. */
  private async writeRows(
    tx: Prisma.TransactionClient,
    change: {
      original: AttendanceEvent;
      removed: AttendanceEvent[];
      next: SequenceEvent | null;
    },
    reason: string,
  ): Promise<string | null> {
    const { original, removed, next } = change;
    for (const event of removed) {
      await tx.attendanceEvent.create({
        data: this.row(event, reason, true),
      });
    }
    if (!next) {
      return null;
    }
    const replacementRow = await tx.attendanceEvent.create({
      data: {
        ...this.row(original, reason, false),
        type: next.type,
        occurred_at: next.occurredAt,
      },
    });
    await shortenAutoClosedLaborEntries(tx, this.audit, original, next, reason);
    return replacementRow.id;
  }

  /**
   * AUT-3000: the new latest state ends open labor time at that event's time (a cancelled only Kommen: at the
   * cancelled time). Entries starting later end at their own start, never before it.
   */
  private async stopLaborIfNotClockedIn(
    tx: Prisma.TransactionClient,
    tenantId: string,
    original: AttendanceEvent,
    remaining: SequenceEvent[],
  ): Promise<PausedTaskWithSite[]> {
    const latest = [...remaining]
      .sort(
        (a, b) =>
          a.occurredAt.getTime() - b.occurredAt.getTime() ||
          (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0),
      )
      .at(-1);
    if (deriveAttendanceState(latest?.type) === 'CLOCKED_IN') {
      return [];
    }
    return closeOpenLaborEntries(
      tx,
      tenantId,
      original.employee_id,
      latest?.occurredAt ?? original.occurred_at,
      true,
    );
  }

  private async loadOriginal(
    tx: Prisma.TransactionClient,
    tenantId: string,
    eventId: string,
    employees: EmployeeIdFilter,
    allowCancelled = false,
  ) {
    const original = await tx.attendanceEvent.findFirst({
      where: {
        id: eventId,
        tenant_id: tenantId,
        employee_id: employees,
        voids_original: false,
      },
      include: { corrections: { select: { id: true, voids_original: true } } },
    });
    if (!original) {
      throw apiError(
        HttpStatus.NOT_FOUND,
        ATTENDANCE_EVENT_NOT_FOUND,
        `Attendance event ${eventId} not found in this tenant`,
      );
    }
    if (original.corrections.some((c) => c.voids_original)) {
      // A correction writes a marker plus a replacement row; a plain cancel only the marker.
      const replacement = original.corrections.find((c) => !c.voids_original);
      if (replacement) {
        throw new HttpException(
          {
            statusCode: HttpStatus.CONFLICT,
            code: ATTENDANCE_EVENT_ALREADY_CORRECTED,
            message: 'Attendance event is already corrected',
            replacementEventId: replacement.id,
          },
          HttpStatus.CONFLICT,
        );
      }
      if (allowCancelled) {
        return original;
      }
      throw apiError(
        HttpStatus.CONFLICT,
        ATTENDANCE_EVENT_ALREADY_CANCELLED,
        'Attendance event is already cancelled',
      );
    }
    return original;
  }

  /** The entry that goes with `original` when a whole pair is cancelled; null when there is none. */
  private async loadPartner(
    tx: Prisma.TransactionClient,
    tenantId: string,
    original: AttendanceEvent,
    expectedId: string | undefined,
  ): Promise<AttendanceEvent | null> {
    const window = await loadSequenceWindow(
      tx,
      tenantId,
      original.employee_id,
      original.occurred_at,
    );
    const partner = findCancelPartner(window, original.id);
    // The dialog names the partner it shows; cancel exactly that one or nothing (the history may differ, e.g. across midnight).
    if (expectedId !== undefined && partner?.id !== expectedId) {
      throw apiError(
        HttpStatus.CONFLICT,
        ATTENDANCE_PARTNER_MISMATCH,
        'The partner entry changed; reload the day and try again',
      );
    }
    return partner
      ? this.loadOriginal(tx, tenantId, partner.id, original.employee_id)
      : null;
  }

  /** Every cancel or correction leaves an audit entry with old value, new value, user (actor) and reason. */
  private async recordAudit(
    tx: Prisma.TransactionClient,
    original: AttendanceEvent,
    reason: string,
    next: SequenceEvent | null,
    replacementId: string | null,
  ): Promise<void> {
    await this.audit.recordTenantMutation(
      {
        entityType: 'AttendanceEvent',
        entityId: original.id,
        action: AuditLogAction.UPDATE,
        source: next ? 'ATTENDANCE_CORRECT' : 'ATTENDANCE_CANCEL',
        before: {
          type: original.type,
          occurred_at: original.occurred_at.toISOString(),
          employee_id: original.employee_id,
        },
        after: next
          ? {
              type: next.type,
              occurred_at: next.occurredAt.toISOString(),
              replacement_event_id: replacementId,
              reason,
            }
          : { voided: true, reason },
      },
      tx,
    );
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
    removed: AttendanceEvent[],
    next: SequenceEvent | null,
  ): Promise<SequenceEvent[]> {
    const from = new Date(
      Math.min(
        ...removed.map((e) => e.occurred_at.getTime()),
        next?.occurredAt.getTime() ?? Infinity,
      ),
    );
    const window = await loadSequenceWindow(
      tx,
      tenantId,
      removed[0].employee_id,
      from,
    );
    const removedIds = new Set(removed.map((e) => e.id));
    const remaining: SequenceEvent[] = window.filter(
      (e) => !removedIds.has(e.id),
    );
    if (next) {
      remaining.push(next);
    }
    const timezone = await loadAttendanceTimezone(
      tx,
      tenantId,
      removed[0].employee_id,
    );
    const violation = findSequenceViolation(remaining);
    if (violation) {
      throw sequenceInvalid(violation, timezone, next === null);
    }
    const touchedAt = [
      ...removed.map((e) => e.occurred_at),
      ...(next ? [next.occurredAt] : []),
    ];
    assertShiftsNotTooLong(remaining, touchedAt);
    assertPastDayClosed(
      remaining,
      {
        touchedAt,
        removedClockOuts: removed
          .filter((e) => e.type === AttendanceEventType.CLOCK_OUT)
          .map((e) => e.occurred_at),
      },
      timezone,
    );
    return remaining;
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
