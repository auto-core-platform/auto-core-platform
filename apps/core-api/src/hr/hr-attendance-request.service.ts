import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import {
  AttendanceCorrectionRequestStatus,
  AttendanceEventSource,
  AttendanceEventType,
  AuditLogAction,
  Prisma,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  parseLocalDate,
  zonedWallClockToUtc,
} from '../workshop/workshop-planner.time.js';
import {
  AttendanceRequestStatusDto,
  CreateHrAttendanceRequestDto,
  HrAttendanceRequestResponseDto,
  RejectHrAttendanceRequestDto,
} from './dto/hr-attendance-request.dto.js';
import { AttendanceEventResponseDto } from './dto/hr-clock.dto.js';
import { HrAttendanceCorrectionService } from './hr-attendance-correction.service.js';
import {
  closeOpenLaborEntries,
  emitPausedTasks,
  type PausedTaskWithSite,
} from './hr-attendance-labor.js';
import { lockEmployeeAttendance } from './hr-attendance-lock.js';
import {
  ATTENDANCE_CORRECTIONS_INCLUDE,
  ATTENDANCE_EVENT_NOT_FOUND,
  EFFECTIVE_ATTENDANCE_WHERE,
  assertNotInFuture,
  assertPastDayClosed,
  assertShiftsNotTooLong,
  deriveAttendanceState,
  findSequenceViolation,
  loadAttendanceTimezone,
  loadSequenceWindow,
  localDay,
  requireNote,
  requireValidDay,
  sequenceInvalid,
  type SequenceEvent,
} from './hr-attendance-sequence.js';
import { mapAttendanceEvent } from './hr-attendance.service.js';
import { HrIdentityService } from './hr-identity.service.js';
import { HrSiteScopeService } from './hr-site-scope.service.js';
import { runSerializableWithRetry } from './hr-serializable-retry.js';

export const ATTENDANCE_REQUEST_NOT_FOUND = 'ATTENDANCE_REQUEST_NOT_FOUND';
export const ATTENDANCE_REQUEST_DECIDED = 'ATTENDANCE_REQUEST_DECIDED';
export const ATTENDANCE_REQUEST_PENDING = 'ATTENDANCE_REQUEST_PENDING';
export const ATTENDANCE_REQUEST_INVALID = 'ATTENDANCE_REQUEST_INVALID';

/** How many of the own requests the employee sees. */
const OWN_REQUEST_LIMIT = 5;

const WITH_CONTEXT = {
  employee: { select: { name: true } },
  event: { select: { occurred_at: true } },
} satisfies Prisma.AttendanceCorrectionRequestInclude;

type RequestRow = Prisma.AttendanceCorrectionRequestGetPayload<{
  include: typeof WITH_CONTEXT;
}>;

function apiError(status: HttpStatus, code: string, message: string) {
  return new HttpException({ statusCode: status, code, message }, status);
}

function invalid(message: string) {
  return apiError(HttpStatus.BAD_REQUEST, ATTENDANCE_REQUEST_INVALID, message);
}

function parseInstant(value: string): Date {
  const date = new Date(value);
  assertNotInFuture(date);
  return date;
}

function isAway(type: AttendanceEventType): boolean {
  return (
    type === AttendanceEventType.PAUSE || type === AttendanceEventType.DOCTOR
  );
}

/**
 * The second punch of a missing one: the return from a break or doctor visit (otherwise the rest of the shift would
 * count as away), or the Gehen of a shift forgotten on a past day. A Kommen after a Pause or Arzt is only the
 * forgotten return and fits alone.
 */
function closingTime(
  type: AttendanceEventType,
  occurredAt: Date,
  endsAt: string | undefined,
  timezone: string,
  clockedOutBefore: boolean,
): Date | null {
  const isClockIn = type === AttendanceEventType.CLOCK_IN;
  if (!isAway(type) && !isClockIn) return null;
  if (!endsAt) {
    if (isAway(type)) throw invalid('endsAt is required for a missing break');
    const pastDay =
      localDay(occurredAt, timezone) < localDay(new Date(), timezone);
    if (clockedOutBefore && pastDay) {
      throw invalid('endsAt is required for a clock-in on a past day');
    }
    return null;
  }
  const end = parseInstant(endsAt);
  if (end.getTime() <= occurredAt.getTime()) {
    throw invalid('endsAt must be after occurredAt');
  }
  return end;
}

/** The punches a request without a wrong entry adds. */
function missingEvents(request: {
  type: AttendanceEventType;
  occurred_at: Date;
  ends_at: Date | null;
}): SequenceEvent[] {
  const closing =
    request.type === AttendanceEventType.CLOCK_IN
      ? AttendanceEventType.CLOCK_OUT
      : AttendanceEventType.CLOCK_IN;
  return [
    { type: request.type, occurredAt: request.occurred_at },
    ...(request.ends_at
      ? [{ type: closing, occurredAt: request.ends_at }]
      : []),
  ].map((e) => ({ ...e, createdAt: new Date() }));
}

function toResponse(row: RequestRow): HrAttendanceRequestResponseDto {
  return {
    id: row.id,
    employeeId: row.employee_id,
    employeeName: row.employee.name,
    eventId: row.event_id,
    type: row.type,
    previousOccurredAt: row.event?.occurred_at ?? null,
    occurredAt: row.occurred_at,
    endsAt: row.ends_at,
    reason: row.reason,
    status: row.status as AttendanceRequestStatusDto,
    decisionNote: row.decision_note,
    createdAt: row.createdAt,
  };
}

/**
 * AUT-3022: employees ask for a wrong or forgotten punch, admins decide in the review list. Approving books through
 * the same append-only rules as an office correction, in one transaction with the status change.
 */
@Injectable()
export class HrAttendanceRequestService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly identity: HrIdentityService,
    private readonly tenantContext: TenantContextService,
    private readonly audit: AuditService,
    private readonly realtime: DashboardRealtimeService,
    private readonly correction: HrAttendanceCorrectionService,
    private readonly siteScope: HrSiteScopeService,
  ) {}

  /** Own effective entries of one local day, to pick the wrong one. */
  async listMyEntries(day: string): Promise<AttendanceEventResponseDto[]> {
    const me = await this.identity.resolveMe();
    const tenantId = await this.tenantContext.getTenantId();
    const timezone = await loadAttendanceTimezone(this.prisma, tenantId, me.id);
    const { year, month, day: date } = parseLocalDate(requireValidDay(day));
    const events = await this.prisma.attendanceEvent.findMany({
      where: {
        tenant_id: tenantId,
        employee_id: me.id,
        occurred_at: {
          gte: zonedWallClockToUtc(timezone, year, month, date, 0, 0),
          lt: zonedWallClockToUtc(timezone, year, month, date + 1, 0, 0),
        },
        ...EFFECTIVE_ATTENDANCE_WHERE,
      },
      include: ATTENDANCE_CORRECTIONS_INCLUDE,
      orderBy: [{ occurred_at: 'asc' }, { createdAt: 'asc' }],
    });
    return events.map((e) => mapAttendanceEvent(e));
  }

  async listMine(): Promise<HrAttendanceRequestResponseDto[]> {
    const me = await this.identity.resolveMe();
    const tenantId = await this.tenantContext.getTenantId();
    const rows = await this.prisma.attendanceCorrectionRequest.findMany({
      where: { tenant_id: tenantId, employee_id: me.id },
      include: WITH_CONTEXT,
      orderBy: { createdAt: 'desc' },
      take: OWN_REQUEST_LIMIT,
    });
    return rows.map(toResponse);
  }

  async listPending(): Promise<HrAttendanceRequestResponseDto[]> {
    this.identity.assertOwnerAdmin();
    const tenantId = await this.tenantContext.getTenantId();
    const rows = await this.prisma.attendanceCorrectionRequest.findMany({
      where: {
        tenant_id: tenantId,
        employee_id: await this.siteScope.employeeFilter(),
        status: AttendanceCorrectionRequestStatus.PENDING,
      },
      include: WITH_CONTEXT,
      orderBy: { createdAt: 'asc' },
    });
    return rows.map(toResponse);
  }

  /** Always for the signed-in employee: the body carries no employee id, and a foreign entry is "not found". */
  async create(
    dto: CreateHrAttendanceRequestDto,
  ): Promise<HrAttendanceRequestResponseDto> {
    const me = await this.identity.resolveMe();
    const tenantId = await this.tenantContext.getTenantId();
    const reason = requireNote(dto.reason);
    const occurredAt = parseInstant(dto.occurredAt);
    const target = dto.eventId
      ? await this.ownWrongEntry(tenantId, me.id, dto.eventId)
      : await this.missingEntry(tenantId, me.id, dto, occurredAt);
    const row = await this.prisma.attendanceCorrectionRequest.create({
      data: {
        tenant_id: tenantId,
        employee_id: me.id,
        ...target,
        occurred_at: occurredAt,
        reason,
      },
      include: WITH_CONTEXT,
    });
    return toResponse(row);
  }

  async approve(id: string): Promise<HrAttendanceRequestResponseDto> {
    this.identity.assertOwnerAdmin();
    const tenantId = await this.tenantContext.getTenantId();
    const request = await this.requirePending(tenantId, id);
    const claim = await this.claimer(tenantId, id, {
      status: AttendanceCorrectionRequestStatus.APPROVED,
    });
    if (request.event_id) {
      await this.correction.correct(
        request.event_id,
        {
          occurredAt: request.occurred_at.toISOString(),
          reason: request.reason,
        },
        claim,
      );
    } else {
      await this.addMissing(tenantId, request, claim);
    }
    return this.reload(tenantId, id);
  }

  async reject(
    id: string,
    dto: RejectHrAttendanceRequestDto,
  ): Promise<HrAttendanceRequestResponseDto> {
    this.identity.assertOwnerAdmin();
    const note = requireNote(dto.reason);
    const tenantId = await this.tenantContext.getTenantId();
    await this.requirePending(tenantId, id);
    const claim = await this.claimer(tenantId, id, {
      status: AttendanceCorrectionRequestStatus.REJECTED,
      decision_note: note,
    });
    await this.prisma.$transaction((tx) => claim(tx));
    return this.reload(tenantId, id);
  }

  private async ownWrongEntry(
    tenantId: string,
    employeeId: string,
    eventId: string,
  ) {
    const event = await this.prisma.attendanceEvent.findFirst({
      where: {
        id: eventId,
        tenant_id: tenantId,
        employee_id: employeeId,
        ...EFFECTIVE_ATTENDANCE_WHERE,
      },
      select: { id: true, type: true },
    });
    if (!event) {
      throw apiError(
        HttpStatus.NOT_FOUND,
        ATTENDANCE_EVENT_NOT_FOUND,
        `Attendance event ${eventId} not found`,
      );
    }
    const open = await this.prisma.attendanceCorrectionRequest.findFirst({
      where: {
        tenant_id: tenantId,
        event_id: eventId,
        status: AttendanceCorrectionRequestStatus.PENDING,
      },
      select: { id: true },
    });
    if (open) {
      throw apiError(
        HttpStatus.CONFLICT,
        ATTENDANCE_REQUEST_PENDING,
        'A request for this entry is already open',
      );
    }
    return { event_id: event.id, type: event.type, ends_at: null };
  }

  /** Refused right away when it cannot be booked as the history stands, instead of failing at approval. */
  private async missingEntry(
    tenantId: string,
    employeeId: string,
    dto: CreateHrAttendanceRequestDto,
    occurredAt: Date,
  ) {
    if (!dto.type) throw invalid('type or eventId is required');
    const timezone = await loadAttendanceTimezone(
      this.prisma,
      tenantId,
      employeeId,
    );
    const previous = await this.prisma.attendanceEvent.findFirst({
      where: {
        tenant_id: tenantId,
        employee_id: employeeId,
        occurred_at: { lt: occurredAt },
        ...EFFECTIVE_ATTENDANCE_WHERE,
      },
      orderBy: [{ occurred_at: 'desc' }, { createdAt: 'desc' }],
      select: { type: true },
    });
    const endsAt = closingTime(
      dto.type,
      occurredAt,
      dto.endsAt,
      timezone,
      deriveAttendanceState(previous?.type) === 'CLOCKED_OUT',
    );
    await this.checkedRun(
      this.prisma,
      tenantId,
      employeeId,
      missingEvents({
        type: dto.type,
        occurred_at: occurredAt,
        ends_at: endsAt,
      }),
    );
    return { event_id: null, type: dto.type, ends_at: endsAt };
  }

  private async requirePending(tenantId: string, id: string) {
    const request = await this.prisma.attendanceCorrectionRequest.findFirst({
      where: { id, tenant_id: tenantId },
    });
    const notFound = () =>
      apiError(
        HttpStatus.NOT_FOUND,
        ATTENDANCE_REQUEST_NOT_FOUND,
        `Request ${id} not found`,
      );
    if (!request) throw notFound();
    await this.siteScope.assertEmployee(request.employee_id, notFound);
    if (request.status !== AttendanceCorrectionRequestStatus.PENDING) {
      throw apiError(
        HttpStatus.CONFLICT,
        ATTENDANCE_REQUEST_DECIDED,
        'The request is already decided',
      );
    }
    return request;
  }

  /** Compare-and-set inside the caller's transaction: a request is decided exactly once. */
  private async claimer(
    tenantId: string,
    id: string,
    data: Pick<
      Prisma.AttendanceCorrectionRequestUncheckedUpdateManyInput,
      'status' | 'decision_note'
    >,
  ) {
    const decidedBy = await this.actorUserId();
    return async (tx: Prisma.TransactionClient): Promise<void> => {
      const result = await tx.attendanceCorrectionRequest.updateMany({
        where: {
          id,
          tenant_id: tenantId,
          status: AttendanceCorrectionRequestStatus.PENDING,
        },
        data: {
          ...data,
          decided_by_user_id: decidedBy,
          decided_at: new Date(),
        },
      });
      if (result.count === 0) {
        throw apiError(
          HttpStatus.CONFLICT,
          ATTENDANCE_REQUEST_DECIDED,
          'The request is already decided',
        );
      }
    };
  }

  /** Books a forgotten punch (with its second one, if any) into the history; the whole run must stay valid. */
  private async addMissing(
    tenantId: string,
    request: {
      id: string;
      employee_id: string;
      type: AttendanceEventType;
      occurred_at: Date;
      ends_at: Date | null;
      reason: string;
    },
    claim: (tx: Prisma.TransactionClient) => Promise<void>,
  ): Promise<void> {
    const added = missingEvents(request);
    let pausedTasks: PausedTaskWithSite[] = [];
    await runSerializableWithRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          await lockEmployeeAttendance(tx, tenantId, request.employee_id);
          await claim(tx);
          const remaining = await this.checkedRun(
            tx,
            tenantId,
            request.employee_id,
            added,
          );
          pausedTasks = await this.stopLaborIfAway(
            tx,
            tenantId,
            request.employee_id,
            remaining,
          );
          for (const event of added) {
            await this.writeMissing(tx, tenantId, request, event);
          }
        },
        { isolationLevel: 'ReadCommitted' },
      ),
    );
    emitPausedTasks(this.realtime, tenantId, pausedTasks);
  }

  private async checkedRun(
    tx: Prisma.TransactionClient,
    tenantId: string,
    employeeId: string,
    added: SequenceEvent[],
  ): Promise<SequenceEvent[]> {
    const window = await loadSequenceWindow(
      tx,
      tenantId,
      employeeId,
      added[0].occurredAt,
    );
    const run = [...window, ...added];
    const timezone = await loadAttendanceTimezone(tx, tenantId, employeeId);
    const violation = findSequenceViolation(run);
    if (violation) throw sequenceInvalid(violation, timezone);
    const touchedAt = added.map((e) => e.occurredAt);
    assertShiftsNotTooLong(run, touchedAt);
    assertPastDayClosed(run, { touchedAt, removedClockOuts: [] }, timezone);
    return run;
  }

  /** As after an office correction: not clocked in any more means no order time keeps running. */
  private async stopLaborIfAway(
    tx: Prisma.TransactionClient,
    tenantId: string,
    employeeId: string,
    run: SequenceEvent[],
  ): Promise<PausedTaskWithSite[]> {
    const latest = run.reduce((a, b) => (b.occurredAt > a.occurredAt ? b : a));
    if (deriveAttendanceState(latest.type) === 'CLOCKED_IN') return [];
    return closeOpenLaborEntries(
      tx,
      tenantId,
      employeeId,
      latest.occurredAt,
      true,
    );
  }

  private async writeMissing(
    tx: Prisma.TransactionClient,
    tenantId: string,
    request: { id: string; employee_id: string; reason: string },
    event: SequenceEvent,
  ): Promise<void> {
    const row = await tx.attendanceEvent.create({
      data: {
        tenant_id: tenantId,
        employee_id: request.employee_id,
        type: event.type,
        source: AttendanceEventSource.MANAGER,
        occurred_at: event.occurredAt,
        note: request.reason,
      },
    });
    await this.audit.recordTenantMutation(
      {
        entityType: 'AttendanceEvent',
        entityId: row.id,
        action: AuditLogAction.CREATE,
        source: 'ATTENDANCE_REQUEST_APPROVED',
        before: null,
        after: {
          type: event.type,
          occurred_at: event.occurredAt.toISOString(),
          employee_id: request.employee_id,
          reason: request.reason,
          request_id: request.id,
        },
      },
      tx,
    );
  }

  private async reload(
    tenantId: string,
    id: string,
  ): Promise<HrAttendanceRequestResponseDto> {
    const row = await this.prisma.attendanceCorrectionRequest.findFirstOrThrow({
      where: { id, tenant_id: tenantId },
      include: WITH_CONTEXT,
    });
    return toResponse(row);
  }

  private async actorUserId(): Promise<string | null> {
    const user = this.tenantContext.getAuthenticatedUser();
    const match = [
      ...(user?.userId ? [{ firebaseUid: user.userId }] : []),
      ...(user?.email ? [{ email: user.email }] : []),
    ];
    if (match.length === 0) return null;
    const dbUser = await this.prisma.user.findFirst({
      where: { OR: match },
      select: { id: true },
    });
    return dbUser?.id ?? null;
  }
}
