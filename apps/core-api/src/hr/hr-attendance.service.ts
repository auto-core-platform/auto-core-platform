import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AttendanceEvent,
  AttendanceEventSource,
  AttendanceEventType,
  AuditLogAction,
  Prisma,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import { runSerializableWithRetry } from './hr-serializable-retry.js';
import {
  loadAttendanceChanges,
  loadOwnChangedRows,
} from './hr-attendance-change.js';
import { lockEmployeeAttendance } from './hr-attendance-lock.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  formatLocalDate,
  parseLocalDate,
  zonedWallClockToUtc,
} from '../workshop/workshop-planner.time.js';
import {
  CreateHrAttendanceDto,
  QueryHrAttendanceDto,
  QueryHrAttendanceSummaryDto,
  QueryMyAttendanceDto,
  AttendanceDayTotalsDto,
  AttendanceReportContextDto,
} from './dto/hr-attendance.dto.js';
import {
  AttendanceDaySummaryDto,
  AttendanceEventResponseDto,
  AttendanceState,
  ClockResponseDto,
  HrMeResponseDto,
  PunchResponseDto,
} from './dto/hr-clock.dto.js';
import {
  ALLOWED_NEXT,
  ATTENDANCE_CORRECTIONS_INCLUDE,
  deriveAttendanceState,
  assertNotInFuture,
  assertShiftsNotTooLong,
  EFFECTIVE_ATTENDANCE_WHERE,
  findSequenceViolation,
  loadSequenceWindow,
  loadSummaryEvents,
  reviewFlaggedIds,
  employeeNotFound,
  requireNote,
  requireValidDay,
  sequenceInvalid,
  type SequenceEvent,
  loadAttendanceTimezone,
} from './hr-attendance-sequence.js';
import {
  ACTIVE_LEAVE_STATUSES,
  entitledAllowanceMinutes,
} from './hr-leave.helpers.js';
import { loadLeaveCountry } from './hr-leave.entitlement.js';
import {
  attendanceOnLeaveDay,
  attendanceOnLeaveReasonRequired,
  combinedDayPart,
  hasLeaveWorkConflict,
  findBlockingLeave,
  findLeaveOnDay,
} from './hr-attendance-leave.js';
import {
  closeOpenLaborEntries,
  emitPausedTasks,
  toPausedTaskDtos,
  type PausedTaskWithSite,
} from './hr-attendance-labor.js';
import {
  summarizeAttendanceDay,
  summarizeAttendanceDays,
  type AttendanceDayWindow,
} from './hr-attendance-summary.js';
import { HrIdentityService } from './hr-identity.service.js';
import { loadAuthorizedEmployeeIds } from './hr-site-scope.js';
import { toScheduleDateOnly } from './hr-work-schedule.mapper.js';
import { averageExpectedMinutesPerWorkday } from './hr-work-schedule.time.js';
import { SiteContextService } from '../site/site-context.service.js';

const STOPS_LABOR_TIME: AttendanceEventType[] = [
  AttendanceEventType.CLOCK_OUT,
  AttendanceEventType.PAUSE,
  AttendanceEventType.DOCTOR,
];

export type AttendanceEventRow = AttendanceEvent & {
  corrections?: {
    voids_original: boolean;
    note: string | null;
    createdAt: Date;
  }[];
};

export function mapAttendanceEvent(
  event: AttendanceEventRow,
  longShift = false,
): AttendanceEventResponseDto {
  const corrections = event.corrections ?? [];
  const voidMarker = corrections.find((c) => c.voids_original);
  return {
    id: event.id,
    employeeId: event.employee_id,
    type: event.type,
    source: event.source,
    occurredAt: event.occurred_at,
    note: event.note,
    createdAt: event.createdAt,
    correctsEventId: event.corrects_event_id,
    voided: Boolean(voidMarker),
    voidReason: voidMarker?.note ?? null,
    voidedAt: voidMarker?.createdAt ?? null,
    needsReview:
      !voidMarker &&
      !event.review_confirmed_at &&
      ((event.source === AttendanceEventSource.AUTO_SHIFT_CLOSE &&
        corrections.length === 0) ||
        longShift),
  };
}

@Injectable()
export class HrAttendanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly identity: HrIdentityService,
    private readonly tenantContext: TenantContextService,
    private readonly realtime: DashboardRealtimeService,
    private readonly audit: AuditService,
    private readonly siteContext: SiteContextService,
  ) {}

  private async getClockForEmployee(
    employeeId: string,
    tenantId: string,
    timezone: string,
  ): Promise<ClockResponseDto> {
    const todayStr = formatLocalDate(new Date(), timezone);
    const { year, month, day } = parseLocalDate(todayStr);
    const startOfToday = zonedWallClockToUtc(timezone, year, month, day, 0, 0);
    const startOfTomorrow = zonedWallClockToUtc(
      timezone,
      year,
      month,
      day + 1,
      0,
      0,
    );
    const endOfToday = new Date(startOfTomorrow.getTime() - 1);

    const [todayEvents, lastEvent, summaryEvents] = await Promise.all([
      this.prisma.attendanceEvent.findMany({
        where: {
          tenant_id: tenantId,
          employee_id: employeeId,
          occurred_at: {
            gte: startOfToday,
            lte: endOfToday,
          },
          ...EFFECTIVE_ATTENDANCE_WHERE,
        },
        include: ATTENDANCE_CORRECTIONS_INCLUDE,
        orderBy: [{ occurred_at: 'asc' }, { createdAt: 'asc' }],
      }),
      this.prisma.attendanceEvent.findFirst({
        where: {
          tenant_id: tenantId,
          employee_id: employeeId,
          ...EFFECTIVE_ATTENDANCE_WHERE,
        },
        include: ATTENDANCE_CORRECTIONS_INCLUDE,
        orderBy: [{ occurred_at: 'desc' }, { createdAt: 'desc' }],
      }),
      loadSummaryEvents(
        this.prisma,
        tenantId,
        employeeId,
        startOfToday,
        startOfTomorrow,
      ),
    ]);

    const changes = await loadAttendanceChanges(
      this.prisma,
      tenantId,
      todayEvents,
    );
    const state = deriveAttendanceState(lastEvent?.type);
    const blockingLeave = await findBlockingLeave(
      this.prisma,
      tenantId,
      employeeId,
      new Date(),
      timezone,
    );

    return {
      timezone,
      state,
      leaveBlocksClockIn: blockingLeave !== null,
      lastEvent: lastEvent ? mapAttendanceEvent(lastEvent) : null,
      todayEvents: todayEvents.map((e) => ({
        ...mapAttendanceEvent(e),
        change: changes.get(e.id) ?? null,
      })),
      summary: summarizeAttendanceDay(
        summaryEvents,
        new Date(),
        startOfToday,
        startOfTomorrow,
      ),
    };
  }

  async punchMe(
    type: AttendanceEventType,
    note?: string,
  ): Promise<PunchResponseDto> {
    const me = await this.identity.resolveMe();
    const tenantId = await this.tenantContext.getTenantId();

    const timezone = await loadAttendanceTimezone(this.prisma, tenantId, me.id);
    let pausedTasks: PausedTaskWithSite[] = [];
    const event = await runSerializableWithRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          await lockEmployeeAttendance(tx, tenantId, me.id);
          pausedTasks = [];
          const lastEvent = await tx.attendanceEvent.findFirst({
            where: {
              tenant_id: tenantId,
              employee_id: me.id,
              ...EFFECTIVE_ATTENDANCE_WHERE,
            },
            orderBy: [{ occurred_at: 'desc' }, { createdAt: 'desc' }],
          });

          const currentState = deriveAttendanceState(lastEvent?.type);
          const allowed = ALLOWED_NEXT[currentState];
          const now = new Date();
          assertNotBeforeLastEvent(lastEvent, now);

          if (!allowed.includes(type)) {
            throw invalidTransition(
              type,
              me.name,
              currentState,
              lastEvent?.occurred_at,
            );
          }

          // Only a fresh clock-in is blocked; ending a running shift stays possible.
          if (
            type === AttendanceEventType.CLOCK_IN &&
            currentState === 'CLOCKED_OUT' &&
            (await findBlockingLeave(tx, tenantId, me.id, now, timezone))
          ) {
            throw attendanceOnLeaveDay();
          }

          if (STOPS_LABOR_TIME.includes(type)) {
            pausedTasks = await closeOpenLaborEntries(tx, tenantId, me.id, now);
          }

          return tx.attendanceEvent.create({
            data: {
              tenant_id: tenantId,
              employee_id: me.id,
              type,
              source: AttendanceEventSource.SELF,
              occurred_at: now,
              note: note ?? null,
            },
          });
        },
        { isolationLevel: 'ReadCommitted' },
      ),
    );

    emitPausedTasks(this.realtime, tenantId, pausedTasks);

    const newState = deriveAttendanceState(type);

    return {
      state: newState,
      event: mapAttendanceEvent(event),
      pausedTasks: toPausedTaskDtos(pausedTasks),
    };
  }

  async getMeProfile(): Promise<HrMeResponseDto> {
    const me = await this.identity.resolveMe();
    const tenantId = await this.tenantContext.getTenantId();
    const timezone = await loadAttendanceTimezone(this.prisma, tenantId, me.id);
    const currentYear = Number(
      formatLocalDate(new Date(), timezone).slice(0, 4),
    );

    const [lastEvent, balance, leaveSum, schedule] = await Promise.all([
      this.prisma.attendanceEvent.findFirst({
        where: {
          tenant_id: tenantId,
          employee_id: me.id,
          ...EFFECTIVE_ATTENDANCE_WHERE,
        },
        orderBy: [{ occurred_at: 'desc' }, { createdAt: 'desc' }],
      }),
      this.prisma.employeeLeaveBalance.findFirst({
        where: {
          tenant_id: tenantId,
          employee_id: me.id,
          year: currentYear,
        },
      }),
      this.prisma.leaveRequest.aggregate({
        where: {
          tenant_id: tenantId,
          employee_id: me.id,
          status: { in: ACTIVE_LEAVE_STATUSES },
          leave_type: 'VACATION',
          start_on: {
            gte: new Date(Date.UTC(currentYear, 0, 1)),
            lte: new Date(Date.UTC(currentYear, 11, 31)),
          },
        },
        _sum: { minutes_charged: true },
      }),
      this.prisma.employeeWorkSchedule.findFirst({
        where: {
          tenant_id: tenantId,
          employee_id: me.id,
          effective_from: {
            lte: toScheduleDateOnly(formatLocalDate(new Date(), timezone)),
          },
        },
        orderBy: { effective_from: 'desc' },
        select: {
          days: {
            select: {
              is_working: true,
              start_time: true,
              end_time: true,
              break_minutes: true,
            },
          },
        },
      }),
    ]);
    // Hire date ahead: the earliest future version applies, like in the office view.
    const applicableSchedule =
      schedule ??
      (await this.prisma.employeeWorkSchedule.findFirst({
        where: { tenant_id: tenantId, employee_id: me.id },
        orderBy: { effective_from: 'asc' },
        select: {
          days: {
            select: {
              is_working: true,
              start_time: true,
              end_time: true,
              break_minutes: true,
            },
          },
        },
      }));

    const clockState = deriveAttendanceState(lastEvent?.type);
    const allowance = entitledAllowanceMinutes(
      balance?.allowance_minutes ?? me.annual_leave_minutes,
      me.hired_on,
      currentYear,
      await loadLeaveCountry(this.prisma, tenantId),
    );
    const carryover = balance?.carryover_minutes ?? 0;
    const bookedMinutes = leaveSum._sum.minutes_charged ?? 0;
    const remainingLeaveMinutes = allowance + carryover - bookedMinutes;

    return {
      employee: {
        id: me.id,
        name: me.name,
        role: me.role,
        hiredOn: me.hired_on ? formatLocalDate(me.hired_on, 'UTC') : null,
        annualLeaveMinutes: me.annual_leave_minutes,
      },
      clockState,
      remainingLeaveMinutes,
      averageWorkdayMinutes: applicableSchedule
        ? averageExpectedMinutesPerWorkday(applicableSchedule.days)
        : 0,
      timezone,
    };
  }

  async getMyClock(): Promise<ClockResponseDto> {
    const me = await this.identity.resolveMe();
    const tenantId = await this.tenantContext.getTenantId();
    const timezone = await loadAttendanceTimezone(this.prisma, tenantId, me.id);

    const [clock, rows] = await Promise.all([
      this.getClockForEmployee(me.id, tenantId, timezone),
      loadOwnChangedRows(this.prisma, tenantId, me.id, new Date()),
    ]);
    const changes = await loadAttendanceChanges(this.prisma, tenantId, rows);
    return {
      ...clock,
      ownChanges: rows.map((e) => ({
        ...mapAttendanceEvent(e),
        change: changes.get(e.id) ?? null,
      })),
    };
  }

  async getEmployeeClock(employeeId: string): Promise<ClockResponseDto> {
    this.identity.assertOwnerAdmin();
    const tenantId = await this.tenantContext.getTenantId();
    const employee = await this.prisma.employee.findFirst({
      where: {
        id: employeeId,
        tenant_id: tenantId,
      },
      select: { id: true },
    });

    if (!employee) {
      throw new NotFoundException(
        `Employee ${employeeId} not found in this tenant`,
      );
    }
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    const allowed = await loadAuthorizedEmployeeIds(
      this.prisma,
      tenantId,
      authorizedSiteIds,
      new Date(),
      [employee.id],
    );
    if (allowed.length === 0) {
      throw new NotFoundException(
        `Employee ${employeeId} not found in this tenant`,
      );
    }

    const timezone = await loadAttendanceTimezone(
      this.prisma,
      tenantId,
      employee.id,
    );
    return this.getClockForEmployee(employee.id, tenantId, timezone);
  }

  /** What the month report needs besides the events: tenant time zone and employee names, nothing else of the roster. */
  async getAttendanceReportContext(): Promise<AttendanceReportContextDto> {
    this.identity.assertAttendanceReportReader();
    const tenantId = await this.tenantContext.getTenantId();
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    const [timezone, authorizedIds] = await Promise.all([
      loadAttendanceTimezone(this.prisma, tenantId),
      loadAuthorizedEmployeeIds(
        this.prisma,
        tenantId,
        authorizedSiteIds,
        new Date(),
      ),
    ]);
    if (authorizedIds.length === 0) {
      return { timezone, employees: [] };
    }
    const employees = await this.prisma.employee.findMany({
      where: { tenant_id: tenantId, id: { in: authorizedIds } },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, is_active: true },
    });
    return {
      timezone,
      employees: employees.map(({ id, name, is_active }) => ({
        id,
        name,
        isActive: is_active,
      })),
    };
  }

  async getAttendanceSummary(
    query: QueryHrAttendanceSummaryDto,
  ): Promise<AttendanceDaySummaryDto> {
    this.identity.assertOwnerAdmin();
    const tenantId = await this.tenantContext.getTenantId();
    const dayText = requireValidDay(query.day);
    const employee = await this.prisma.employee.findFirst({
      where: { id: query.employeeId, tenant_id: tenantId },
      select: { id: true },
    });
    if (!employee) {
      throw employeeNotFound(query.employeeId);
    }
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    const allowed = await loadAuthorizedEmployeeIds(
      this.prisma,
      tenantId,
      authorizedSiteIds,
      new Date(`${dayText}T00:00:00.000Z`),
      [employee.id],
    );
    if (allowed.length === 0) {
      throw employeeNotFound(query.employeeId);
    }
    const timezone = await loadAttendanceTimezone(
      this.prisma,
      tenantId,
      query.employeeId,
    );
    const { year, month, day } = parseLocalDate(dayText);
    const dayStart = zonedWallClockToUtc(timezone, year, month, day, 0, 0);
    const dayEnd = zonedWallClockToUtc(timezone, year, month, day + 1, 0, 0);

    const events = await loadSummaryEvents(
      this.prisma,
      tenantId,
      query.employeeId,
      dayStart,
      dayEnd,
    );

    const summary = summarizeAttendanceDay(
      events,
      new Date(),
      dayStart,
      dayEnd,
    );
    const leaves = await findLeaveOnDay(
      this.prisma,
      tenantId,
      query.employeeId,
      dayText,
    );
    return {
      ...summary,
      leaveDayPart: combinedDayPart(leaves),
      leaveConflict: hasLeaveWorkConflict(
        leaves,
        (from, to) =>
          summarizeAttendanceDay(events, new Date(), from, to).workMinutes,
        dayStart,
        zonedWallClockToUtc(timezone, year, month, day, 12, 0),
        dayEnd,
      ),
    };
  }

  /** AUT-3021: own events; the person comes from the session, never from the request. */
  async getMyAttendance(
    query: QueryMyAttendanceDto,
  ): Promise<AttendanceEventResponseDto[]> {
    const me = await this.identity.resolveMe();
    const tenantId = await this.tenantContext.getTenantId();
    return this.loadAttendance(tenantId, {
      from: query.from,
      to: query.to,
      employeeId: me.id,
    });
  }

  /** AUT-3021: own day totals, same rule as the team view. */
  async getMyAttendanceDayTotals(
    query: QueryMyAttendanceDto,
  ): Promise<AttendanceDayTotalsDto[]> {
    const me = await this.identity.resolveMe();
    const tenantId = await this.tenantContext.getTenantId();
    return this.loadAttendanceDayTotals(tenantId, {
      from: query.from,
      to: query.to,
      employeeId: me.id,
    });
  }

  /**
   * Day totals per employee and local day for [from, to] (AUT-2997): one rule for month view, CSV and team rows.
   * Shifts over midnight are cut at the day borders; carry-in and the next event are loaded beyond the range.
   */
  async getAttendanceDayTotals(
    query: QueryHrAttendanceDto,
  ): Promise<AttendanceDayTotalsDto[]> {
    this.identity.assertAttendanceReportReader();
    const tenantId = await this.tenantContext.getTenantId();
    return this.loadAttendanceDayTotals(tenantId, query);
  }

  private async loadAttendanceDayTotals(
    tenantId: string,
    query: QueryHrAttendanceDto,
  ): Promise<AttendanceDayTotalsDto[]> {
    const timezone = await loadAttendanceTimezone(
      this.prisma,
      tenantId,
      query.employeeId,
    );
    const from = parseLocalDate(query.from);
    const to = parseLocalDate(query.to);
    const dayCount =
      Math.round(
        (Date.UTC(to.year, to.month - 1, to.day) -
          Date.UTC(from.year, from.month - 1, from.day)) /
          86_400_000,
      ) + 1;
    if (dayCount < 1) {
      throw new BadRequestException(
        'to date must be greater than or equal to from date',
      );
    }
    if (dayCount > 31) {
      throw new BadRequestException('Date range cannot exceed 31 days');
    }
    const windows: AttendanceDayWindow[] = Array.from(
      { length: dayCount },
      (_, i) => {
        const d = new Date(Date.UTC(from.year, from.month - 1, from.day + i));
        const [y, m, dd] = [
          d.getUTCFullYear(),
          d.getUTCMonth() + 1,
          d.getUTCDate(),
        ];
        return {
          day: `${y}-${String(m).padStart(2, '0')}-${String(dd).padStart(2, '0')}`,
          start: zonedWallClockToUtc(timezone, y, m, dd, 0, 0),
          end: zonedWallClockToUtc(timezone, y, m, dd + 1, 0, 0),
          nightEnd: zonedWallClockToUtc(timezone, y, m, dd, 6, 0),
          nightStart: zonedWallClockToUtc(timezone, y, m, dd, 20, 0),
        };
      },
    );
    const rangeStart = windows[0].start;
    const rangeEnd = windows[windows.length - 1].end;
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    const authorizedIds = await loadAuthorizedEmployeeIds(
      this.prisma,
      tenantId,
      authorizedSiteIds,
      new Date(`${query.to}T00:00:00.000Z`),
      query.employeeId ? [query.employeeId] : undefined,
    );
    if (authorizedIds.length === 0) {
      return [];
    }
    const margin = 3 * 24 * 3_600_000;
    const base = {
      tenant_id: tenantId,
      employee_id: { in: authorizedIds },
      ...EFFECTIVE_ATTENDANCE_WHERE,
    };
    const select = { employee_id: true, type: true, occurred_at: true };
    const [before, inside, after] = await Promise.all([
      this.prisma.attendanceEvent.findMany({
        where: {
          ...base,
          occurred_at: {
            gte: new Date(rangeStart.getTime() - margin),
            lt: rangeStart,
          },
        },
        orderBy: [{ occurred_at: 'asc' }, { createdAt: 'asc' }],
        select,
      }),
      this.prisma.attendanceEvent.findMany({
        where: { ...base, occurred_at: { gte: rangeStart, lt: rangeEnd } },
        orderBy: [{ occurred_at: 'asc' }, { createdAt: 'asc' }],
        select,
      }),
      this.prisma.attendanceEvent.findMany({
        where: {
          ...base,
          occurred_at: {
            gte: rangeEnd,
            lt: new Date(rangeEnd.getTime() + margin),
          },
        },
        orderBy: [{ occurred_at: 'asc' }, { createdAt: 'asc' }],
        select,
      }),
    ]);
    const byEmployee = new Map<
      string,
      { type: AttendanceEventType; occurredAt: Date }[]
    >();
    for (const e of [...before, ...inside, ...after]) {
      const list = byEmployee.get(e.employee_id) ?? [];
      list.push({ type: e.type, occurredAt: e.occurred_at });
      byEmployee.set(e.employee_id, list);
    }
    const now = new Date();
    return [...byEmployee.entries()].flatMap(([employeeId, events]) =>
      summarizeAttendanceDays(events, windows, now).map((row) => ({
        employeeId,
        ...row,
      })),
    );
  }

  async getAttendance(
    query: QueryHrAttendanceDto,
  ): Promise<AttendanceEventResponseDto[]> {
    this.identity.assertAttendanceReportReader();
    const tenantId = await this.tenantContext.getTenantId();
    const events = await this.loadAttendance(tenantId, query);
    if (this.identity.isOwnerAdmin()) return events;
    // The month report needs times only: entry notes, void reasons and the change history stay with OWNER/ADMIN (AUT-3018).
    return events.map((event) => ({
      ...event,
      note: null,
      voidReason: null,
      change: null,
    }));
  }

  private async loadAttendance(
    tenantId: string,
    query: QueryHrAttendanceDto,
  ): Promise<AttendanceEventResponseDto[]> {
    const timezone = await loadAttendanceTimezone(
      this.prisma,
      tenantId,
      query.employeeId,
    );

    const {
      year: fromY,
      month: fromM,
      day: fromD,
    } = parseLocalDate(query.from);
    const { year: toY, month: toM, day: toD } = parseLocalDate(query.to);

    const startUtcGuess = Date.UTC(fromY, fromM - 1, fromD);
    const endUtcGuess = Date.UTC(toY, toM - 1, toD);

    if (endUtcGuess < startUtcGuess) {
      throw new BadRequestException(
        'to date must be greater than or equal to from date',
      );
    }

    const diffDays =
      Math.round((endUtcGuess - startUtcGuess) / (1000 * 60 * 60 * 24)) + 1;
    if (diffDays > 31) {
      throw new BadRequestException('Date range cannot exceed 31 days');
    }

    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    const authorizedIds = await loadAuthorizedEmployeeIds(
      this.prisma,
      tenantId,
      authorizedSiteIds,
      new Date(`${query.to}T00:00:00.000Z`),
      query.employeeId ? [query.employeeId] : undefined,
    );
    if (authorizedIds.length === 0) {
      return [];
    }

    const rangeStart = zonedWallClockToUtc(timezone, fromY, fromM, fromD, 0, 0);
    const nextToStart = zonedWallClockToUtc(timezone, toY, toM, toD + 1, 0, 0);
    const rangeEnd = new Date(nextToStart.getTime() - 1);

    const events = await this.prisma.attendanceEvent.findMany({
      where: {
        tenant_id: tenantId,
        employee_id: { in: authorizedIds },
        occurred_at: {
          gte: rangeStart,
          lte: rangeEnd,
        },
        voids_original: false,
      },
      include: ATTENDANCE_CORRECTIONS_INCLUDE,
      orderBy: [{ occurred_at: 'asc' }, { createdAt: 'asc' }],
    });

    const longShifts = await this.loadLongShiftIds(
      tenantId,
      events.map((e) => e.employee_id),
      rangeStart,
      rangeEnd,
    );
    const changes = await loadAttendanceChanges(this.prisma, tenantId, events);
    return events.map((e) => ({
      ...mapAttendanceEvent(e, longShifts.has(e.id)),
      change: changes.get(e.id) ?? null,
    }));
  }

  /** Entries of shifts over the review threshold (AUT-2589); shifts are looked up beyond the range borders. */
  private async loadLongShiftIds(
    tenantId: string,
    employeeIds: string[],
    rangeStart: Date,
    rangeEnd: Date,
  ): Promise<Set<string>> {
    if (employeeIds.length === 0) {
      return new Set();
    }
    const margin = 3 * 24 * 3_600_000;
    const rows = await this.prisma.attendanceEvent.findMany({
      where: {
        tenant_id: tenantId,
        employee_id: { in: [...new Set(employeeIds)] },
        occurred_at: {
          gte: new Date(rangeStart.getTime() - margin),
          lte: new Date(rangeEnd.getTime() + margin),
        },
        ...EFFECTIVE_ATTENDANCE_WHERE,
      },
      orderBy: [{ occurred_at: 'asc' }, { createdAt: 'asc' }],
      select: { id: true, employee_id: true, type: true, occurred_at: true },
    });
    const byEmployee = new Map<string, typeof rows>();
    for (const row of rows) {
      byEmployee.set(row.employee_id, [
        ...(byEmployee.get(row.employee_id) ?? []),
        row,
      ]);
    }
    const flagged = new Set<string>();
    for (const list of byEmployee.values()) {
      const ids = reviewFlaggedIds(
        list.map((r) => ({
          id: r.id,
          type: r.type,
          occurredAt: r.occurred_at,
        })),
      );
      ids.forEach((id) => flagged.add(id));
    }
    return flagged;
  }

  /** AUT-2685: a clock-in on a booked vacation day needs a reason; returns the blocking leave id (for the audit) or null. */
  private async requireReasonOnLeaveDay(
    tx: Prisma.TransactionClient,
    tenantId: string,
    dto: CreateHrAttendanceDto,
    occurredAt: Date,
    timezone: string,
  ): Promise<string | null> {
    if (dto.type !== AttendanceEventType.CLOCK_IN) return null;
    const leave = await findBlockingLeave(
      tx,
      tenantId,
      dto.employeeId,
      occurredAt,
      timezone,
    );
    if (!leave) return null;
    if (!(dto.note ?? '').trim()) throw attendanceOnLeaveReasonRequired();
    return leave.id;
  }

  /** Ids only: no name and no free text (the reason stays on the event note). */
  private async auditLeaveDayEntry(
    tx: Prisma.TransactionClient,
    eventId: string,
    employeeId: string,
    leaveRequestId: string,
    type: AttendanceEventType,
  ): Promise<void> {
    await this.audit.recordTenantMutation(
      {
        entityType: 'AttendanceEvent',
        entityId: eventId,
        action: AuditLogAction.CREATE,
        source: 'ATTENDANCE_ON_LEAVE_DAY',
        after: {
          employee_id: employeeId,
          leave_request_id: leaveRequestId,
          type,
        },
      },
      tx,
    );
  }

  /** AUT-3002: who punched for whom; the actor comes from the request context. */
  private async auditManagerPunch(
    tx: Prisma.TransactionClient,
    eventId: string,
    employeeId: string,
    entry: {
      type: AttendanceEventType;
      occurredAt: Date;
      reason: string | null;
    },
  ): Promise<void> {
    await this.audit.recordTenantMutation(
      {
        entityType: 'AttendanceEvent',
        entityId: eventId,
        action: AuditLogAction.CREATE,
        source: 'ATTENDANCE_MANAGER_PUNCH',
        before: null,
        after: {
          type: entry.type,
          occurred_at: entry.occurredAt.toISOString(),
          employee_id: employeeId,
          reason: entry.reason,
        },
      },
      tx,
    );
  }

  async punchEmployee(dto: CreateHrAttendanceDto): Promise<PunchResponseDto> {
    this.identity.assertOwnerAdmin();
    const tenantId = await this.tenantContext.getTenantId();

    const employee = await this.prisma.employee.findFirst({
      where: {
        id: dto.employeeId,
        tenant_id: tenantId,
      },
    });

    if (!employee) {
      throw new NotFoundException(
        `Employee ${dto.employeeId} not found in this tenant`,
      );
    }
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    const allowed = await loadAuthorizedEmployeeIds(
      this.prisma,
      tenantId,
      authorizedSiteIds,
      dto.occurredAt ? new Date(dto.occurredAt) : new Date(),
      [employee.id],
    );
    if (allowed.length === 0) {
      throw new NotFoundException(
        `Employee ${dto.employeeId} not found in this tenant`,
      );
    }

    if (!employee.is_active && dto.type === AttendanceEventType.CLOCK_IN) {
      throw new NotFoundException(
        `Active employee ${dto.employeeId} not found in this tenant`,
      );
    }

    let occurredAt = new Date();
    if (dto.occurredAt) {
      occurredAt = new Date(dto.occurredAt);
      if (isNaN(occurredAt.getTime())) {
        throw new BadRequestException('Invalid occurredAt timestamp');
      }
      assertNotInFuture(occurredAt);
    }
    const note = dto.occurredAt ? requireNote(dto.note) : (dto.note ?? null);
    const timezone = await loadAttendanceTimezone(
      this.prisma,
      tenantId,
      dto.employeeId,
    );
    let leaveRequestId: string | null = null;
    let shiftEvents: SequenceEvent[] = [];
    let pausedTasks: PausedTaskWithSite[] = [];
    const event = await runSerializableWithRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          await lockEmployeeAttendance(tx, tenantId, dto.employeeId);
          pausedTasks = [];
          leaveRequestId = null;
          leaveRequestId = await this.requireReasonOnLeaveDay(
            tx,
            tenantId,
            dto,
            occurredAt,
            timezone,
          );
          if (!dto.occurredAt) {
            const lastEvent = await tx.attendanceEvent.findFirst({
              where: {
                tenant_id: tenantId,
                employee_id: dto.employeeId,
                ...EFFECTIVE_ATTENDANCE_WHERE,
              },
              orderBy: [{ occurred_at: 'desc' }, { createdAt: 'desc' }],
            });
            assertNotBeforeLastEvent(lastEvent, occurredAt);
          }
          const window = await loadSequenceWindow(
            tx,
            tenantId,
            dto.employeeId,
            occurredAt,
          );
          const violation = findSequenceViolation([
            ...window,
            { type: dto.type, occurredAt, createdAt: new Date() },
          ]);
          if (violation) {
            const latest = window.at(-1);
            if (!dto.occurredAt) {
              throw invalidTransition(
                dto.type,
                employee.name,
                deriveAttendanceState(latest?.type),
                latest?.occurredAt,
              );
            }
            throw sequenceInvalid(
              violation,
              await loadAttendanceTimezone(
                this.prisma,
                tenantId,
                dto.employeeId,
              ),
            );
          }

          shiftEvents = [
            ...window,
            { type: dto.type, occurredAt, createdAt: new Date() },
          ];
          assertShiftsNotTooLong(shiftEvents, [occurredAt]);

          // A backdated event with a later effective event does not change
          // the current state, so running labor time must stay untouched.
          const isLatest = !window.some((e) => e.occurredAt > occurredAt);
          if (isLatest && STOPS_LABOR_TIME.includes(dto.type)) {
            pausedTasks = await closeOpenLaborEntries(
              tx,
              tenantId,
              dto.employeeId,
              occurredAt,
            );
          }

          const created = await tx.attendanceEvent.create({
            data: {
              tenant_id: tenantId,
              employee_id: dto.employeeId,
              type: dto.type,
              source: AttendanceEventSource.MANAGER,
              occurred_at: occurredAt,
              note,
            },
          });
          // AUT-3002: exactly one audit entry per manager punch (AZG § 26); on a
          // vacation day the ids-only leave entry is that one entry.
          if (leaveRequestId) {
            await this.auditLeaveDayEntry(
              tx,
              created.id,
              dto.employeeId,
              leaveRequestId,
              dto.type,
            );
          } else {
            await this.auditManagerPunch(tx, created.id, dto.employeeId, {
              type: dto.type,
              occurredAt: created.occurred_at,
              reason: note,
            });
          }
          return created;
        },
        { isolationLevel: 'ReadCommitted' },
      ),
    );

    emitPausedTasks(this.realtime, tenantId, pausedTasks);

    const clock = await this.getClockForEmployee(
      dto.employeeId,
      tenantId,
      await loadAttendanceTimezone(this.prisma, tenantId, dto.employeeId),
    );

    return {
      state: clock.state,
      event: mapAttendanceEvent(
        event,
        reviewFlaggedIds(
          shiftEvents.map((e) => (e.id ? e : { ...e, id: event.id })),
        ).has(event.id),
      ),
      pausedTasks: toPausedTaskDtos(pausedTasks),
    };
  }
}

/**
 * AUT-1380: a stale punch (second device already changed the state) answers 409 with a
 * stable code plus the current state, so the client can reload and name it.
 */
function invalidTransition(
  type: AttendanceEventType,
  employeeName: string,
  currentState: AttendanceState,
  since: Date | undefined,
): ConflictException {
  return new ConflictException({
    code: 'HR_ATTENDANCE_INVALID_TRANSITION',
    message: `Cannot punch ${type} while employee is in state ${currentState}`,
    employeeName,
    currentState,
    since: since ? since.toISOString() : '',
  });
}

function assertNotBeforeLastEvent(
  lastEvent: { occurred_at: Date } | null,
  occurredAt: Date,
): void {
  if (lastEvent && occurredAt <= lastEvent.occurred_at) {
    throw new ConflictException({ code: 'HR_ATTENDANCE_LATER_EVENT_EXISTS' });
  }
}
