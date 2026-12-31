import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  LeaveDayPart,
  LeaveNoticeKind,
  LeaveNoticeScope,
  LeaveRequestStatus,
  LeaveType,
  type Prisma,
} from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { callerHoldsPermission } from '../permissions/customer-read-access.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { formatLocalDate } from '../workshop/workshop-planner.time.js';
import { loadAuthorizedEmployeeIds } from './hr-site-scope.js';
import type {
  CancelLeaveDto,
  CreateEmployeeLeaveDto,
  CreateMyLeaveDto,
  LeaveNoticeResponseDto,
  LeaveSettingsDto,
  LeaveBalanceResponseDto,
  LeavePreviewPartDto,
  LeavePreviewResponseDto,
  LeaveRequestResponseDto,
  MyLeaveResponseDto,
  PatchLeaveBalanceDto,
  QueryHrLeaveDto,
  QueryLeavePreviewDto,
  RejectLeaveDto,
  UpdateLeaveRequestDto,
} from './dto/hr-leave.dto.js';
import { HrIdentityService } from './hr-identity.service.js';
import {
  recordLeaveNoticeInTx,
  recordLeaveRequestedOutboxInTx,
  toLeaveNoticeDto,
} from './hr-leave-notices.helper.js';
import { sickOnVacationFilter } from './hr-leave-sick.helpers.js';
import type {
  CreateLeaveBookingInput,
  LeaveBalanceAdjustmentInput,
  ValidatedDateRange,
} from './hr-leave.helpers.js';
import {
  ACTIVE_LEAVE_STATUSES,
  applyDayPart,
  assertNotBeforeHireDate,
  assertSelfCancellableType,
  deductsFromBalance,
  calculateRemainingLeaveMinutes,
  LEAVE_BALANCE_NEGATIVE,
  entitledAllowanceMinutes,
  formatUtcDateOnly,
  normalizeCancelReason,
  resolveDayPart,
  toLeaveRequestDto,
  toUtcDateOnly,
  LEAVE_ERROR_CODES,
  currentYearAllowanceChange,
  lockAnnualLeaveMinutes,
  lockEmployeeForLeave,
  minutesToHours,
  splitDateRangeByYear,
  validateDateRange,
  validateLeaveTransition,
} from './hr-leave.helpers.js';
import {
  accruedLeaveMinutes,
  loadLeaveCountry,
  type LeaveCountry,
} from './hr-leave.entitlement.js';
import { loadOpenReminder } from './hr-leave-ledger.js';
import { HrWorkdayService } from './hr-workday.service.js';

function entitledBalance(
  balance: { allowance_minutes: number; carryover_minutes: number },
  hiredOn: Date | null | undefined,
  year: number,
  country: LeaveCountry,
) {
  return {
    ...balance,
    allowance_minutes: entitledAllowanceMinutes(
      balance.allowance_minutes,
      hiredOn,
      year,
      country,
    ),
  };
}

/** Hint only: earned leave when the booked total goes beyond it in the first six months, else null. */
function exceededAccrual(input: {
  annualMinutes: number;
  allowanceMinutes: number;
  hiredOn: Date | null;
  startOn: Date;
  country: LeaveCountry;
  usage: { bookedMinutes: number; carryoverMinutes: number };
}): number | null {
  const accrued = accruedLeaveMinutes(
    input.annualMinutes,
    input.hiredOn,
    input.startOn,
    input.country,
  );
  if (accrued === null) return null;
  const available =
    Math.min(accrued, input.allowanceMinutes) + input.usage.carryoverMinutes;
  return input.usage.bookedMinutes > available ? available : null;
}

type LeaveDb = Prisma.TransactionClient | PrismaService;

export { formatUtcDateOnly, toUtcDateOnly };
export type { CreateLeaveBookingInput, ValidatedDateRange };

@Injectable()
export class HrLeaveService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly identityService: HrIdentityService,
    private readonly workdayService: HrWorkdayService,
    @Optional()
    @Inject(PermissionResolver)
    private readonly permissionResolver?: PermissionResolver,
    @Optional()
    private readonly siteContext?: SiteContextService,
  ) {}

  async getMyLeave(queryYear?: number): Promise<MyLeaveResponseDto> {
    const me = await this.identityService.resolveMe();
    const tenantId = await this.tenantContext.getTenantId();
    const calendar = await this.workdayService.loadTenantCalendar(tenantId);
    const currentYear = Number(
      formatLocalDate(new Date(), calendar.timezone).slice(0, 4),
    );
    const year = queryYear ?? currentYear;

    // Read-only: a missing balance is derived from the employee, never persisted.
    const balance = (await this.prisma.employeeLeaveBalance.findFirst({
      where: { tenant_id: tenantId, employee_id: me.id, year },
    })) ?? {
      allowance_minutes: me.annual_leave_minutes,
      carryover_minutes: 0,
    };

    const startOfYear = new Date(Date.UTC(year, 0, 1));
    const startOfNextYear = new Date(Date.UTC(year + 1, 0, 1));

    const bookings = await this.prisma.leaveRequest.findMany({
      where: {
        tenant_id: tenantId,
        employee_id: me.id,
        start_on: {
          gte: startOfYear,
          lt: startOfNextYear,
        },
      },
      orderBy: [{ start_on: 'asc' }],
      include: {
        employee: {
          select: { id: true, name: true, role: true },
        },
      },
    });

    const minutesOf = (status: LeaveRequestStatus) =>
      bookings
        .filter((b) => b.status === status && deductsFromBalance(b.leave_type))
        .reduce((acc, curr) => acc + curr.minutes_charged, 0);
    // Open requests reserve the balance ("vorgemerkt") until decided.
    const pendingMinutes = minutesOf(LeaveRequestStatus.REQUESTED);
    const bookedMinutes = minutesOf(LeaveRequestStatus.BOOKED) + pendingMinutes;

    const country = await loadLeaveCountry(this.prisma, tenantId);
    const allowanceMinutes = entitledAllowanceMinutes(
      balance.allowance_minutes,
      me.hired_on,
      year,
      country,
    );
    const carryoverMinutes = balance.carryover_minutes;
    const remainingMinutes = calculateRemainingLeaveMinutes(
      allowanceMinutes,
      carryoverMinutes,
      bookedMinutes,
    );

    return {
      year,
      allowanceMinutes,
      carryoverMinutes,
      remainingMinutes,
      pendingMinutes,
      requiresApproval: await this.requiresApproval(tenantId),
      reminder: await loadOpenReminder(
        this.prisma,
        tenantId,
        me,
        currentYear,
        country,
      ),
      bookings: bookings.map((b) => toLeaveRequestDto(b)),
    };
  }

  async createMyLeave(dto: CreateMyLeaveDto): Promise<LeaveRequestResponseDto> {
    const me = await this.identityService.resolveMe();
    const tenantId = await this.tenantContext.getTenantId();
    const createdByUserId = await this.resolvePostgresUserId();
    await this.assertSelfBookingNotInPast(tenantId, dto.startOn);
    const role = this.tenantContext.getAuthenticatedUser()?.role;
    const isAdmin = role === 'OWNER' || role === 'ADMIN';
    const needsApproval = !isAdmin && (await this.requiresApproval(tenantId));

    return this.createLeaveBooking({
      status: needsApproval
        ? LeaveRequestStatus.REQUESTED
        : LeaveRequestStatus.BOOKED,
      tenantId,
      employeeId: me.id,
      annualLeaveMinutes: me.annual_leave_minutes,
      hiredOn: me.hired_on,
      startOnStr: dto.startOn,
      endOnStr: dto.endOn,
      note: dto.note,
      dayPart: dto.dayPart,
      leaveType: LeaveType.VACATION,
      createdByUserId,
    });
  }

  /** Self-booking is allowed from today on (tenant timezone); OWNER/ADMIN may back-date. */
  private async assertSelfBookingNotInPast(
    tenantId: string,
    startOnStr: string,
  ): Promise<void> {
    const role = this.tenantContext.getAuthenticatedUser()?.role;
    if (role === 'OWNER' || role === 'ADMIN') return;
    const calendar = await this.workdayService.loadTenantCalendar(tenantId);
    if (startOnStr < formatLocalDate(new Date(), calendar.timezone)) {
      throw new BadRequestException({
        code: LEAVE_ERROR_CODES.START_IN_PAST,
        message: 'Leave cannot start in the past',
      });
    }
  }

  async createEmployeeLeave(
    dto: CreateEmployeeLeaveDto,
  ): Promise<LeaveRequestResponseDto> {
    this.identityService.assertOwnerAdmin();
    const tenantId = await this.tenantContext.getTenantId();

    const employee = await this.requireEmployee(tenantId, dto.employeeId);

    const createdByUserId = await this.resolvePostgresUserId();

    return this.createLeaveBooking({
      tenantId,
      employeeId: employee.id,
      annualLeaveMinutes: employee.annual_leave_minutes,
      hiredOn: employee.hired_on,
      startOnStr: dto.startOn,
      endOnStr: dto.endOn,
      note: dto.note,
      dayPart: dto.dayPart,
      leaveType: dto.leaveType ?? LeaveType.VACATION,
      createdByUserId,
    });
  }

  /**
   * Read-only dry run of a booking: same range validation, chargeable-minute
   * calculation and balance arithmetic as createLeaveBooking, without writes.
   */
  async previewLeave(
    query: QueryLeavePreviewDto,
  ): Promise<LeavePreviewResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    let target: {
      id: string;
      annual_leave_minutes: number;
      hired_on: Date | null;
    };
    if (query.employeeId) {
      this.identityService.assertOwnerAdmin();
      const employee = await this.prisma.employee.findFirst({
        where: { id: query.employeeId, tenant_id: tenantId },
      });
      if (!employee) {
        throw new NotFoundException(`Employee ${query.employeeId} not found`);
      }
      target = employee;
    } else {
      target = await this.identityService.resolveMe();
    }

    const ranges = splitDateRangeByYear(query.startOn, query.endOn);
    assertNotBeforeHireDate(target.hired_on, query.startOn);
    const dayPart = resolveDayPart(query.dayPart, query.startOn, query.endOn);
    const calendar = await this.workdayService.loadTenantCalendar(tenantId);

    const country = await loadLeaveCountry(this.prisma, tenantId);

    const parts: LeavePreviewPartDto[] = [];
    let missingHolidayYear: number | null = null;
    for (const range of ranges) {
      const counted = await this.workdayService.countChargeable(
        tenantId,
        target.id,
        range.startOnStr,
        range.endOnStr,
        calendar.timezone,
        calendar.openingHours,
        calendar.holidays,
      );
      missingHolidayYear ??= counted.missingHolidayYear;
      if (counted.minutes === 0) continue;
      const { workdays } = counted;
      const minutes = applyDayPart(counted.minutes, dayPart);

      const balance = await this.prisma.employeeLeaveBalance.findFirst({
        where: {
          tenant_id: tenantId,
          employee_id: target.id,
          year: range.year,
        },
      });
      const alreadyBooked = await this.sumBookedMinutes(
        this.prisma,
        tenantId,
        target.id,
        range.year,
        query.excludeLeaveId,
      );
      const entitled = entitledBalance(
        {
          allowance_minutes:
            balance?.allowance_minutes ?? target.annual_leave_minutes,
          carryover_minutes: balance?.carryover_minutes ?? 0,
        },
        target.hired_on,
        range.year,
        country,
      );
      const remainingBeforeMinutes = calculateRemainingLeaveMinutes(
        entitled.allowance_minutes,
        entitled.carryover_minutes,
        alreadyBooked,
      );
      parts.push({
        year: range.year,
        workdays,
        minutesCharged: minutes,
        remainingBeforeMinutes,
        remainingAfterMinutes: remainingBeforeMinutes - minutes,
        bookable: minutes <= remainingBeforeMinutes,
        accruedMinutes: exceededAccrual({
          annualMinutes:
            balance?.allowance_minutes ?? target.annual_leave_minutes,
          allowanceMinutes: entitled.allowance_minutes,
          hiredOn: target.hired_on,
          startOn: range.startOnDate,
          country,
          usage: await this.usageAgainstAccrual({
            tenantId,
            employeeId: target.id,
            hiredOn: target.hired_on,
            year: range.year,
            bookedMinutes: alreadyBooked + minutes,
            carryoverMinutes: entitled.carryover_minutes,
            earlierParts: parts,
            excludeId: query.excludeLeaveId,
          }),
        }),
      });
    }

    return {
      workdays: parts.reduce((sum, part) => sum + part.workdays, 0),
      minutesCharged: parts.reduce((sum, part) => sum + part.minutesCharged, 0),
      bookable: parts.length > 0 && parts.every((part) => part.bookable),
      parts,
      missingHolidayYear,
    };
  }

  async cancelLeave(
    id: string,
    dto?: CancelLeaveDto,
  ): Promise<LeaveRequestResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    // The caller is known before any booking is read: nothing is returned before ownership is checked.
    const canManageAll = await callerHoldsPermission(
      this.tenantContext,
      this.permissionResolver,
      'hr.leave.update',
    );
    const me = canManageAll ? null : await this.identityService.resolveMe();
    const booking = await this.prisma.leaveRequest.findFirst({
      where: { id, tenant_id: tenantId },
      include: { employee: true },
    });
    // Unknown and foreign ids look the same.
    if (!booking || (me && booking.employee_id !== me.id)) {
      throw new NotFoundException('Leave request not found');
    }

    if (
      booking.status === LeaveRequestStatus.CANCELLED ||
      booking.status === LeaveRequestStatus.REJECTED
    ) {
      return toLeaveRequestDto(booking);
    }

    if (me) {
      assertSelfCancellableType(booking.leave_type);
      const calendar = await this.workdayService.loadTenantCalendar(tenantId);
      const todayStr = formatLocalDate(new Date(), calendar.timezone);
      const bookingStartStr = formatUtcDateOnly(booking.start_on);

      if (bookingStartStr < todayStr) {
        throw new ForbiddenException('Cannot cancel past leave');
      }
    }

    const actorUserId = me ? null : await this.resolvePostgresUserId();
    const updated = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.leaveRequest.update({
        where: {
          tenant_id_id: {
            tenant_id: tenantId,
            id: booking.id,
          },
        },
        data: {
          status: LeaveRequestStatus.CANCELLED,
          cancel_reason: normalizeCancelReason(dto),
        },
        include: { employee: true },
      });

      await this.recordCancellationNoticeInTx(tx, {
        tenantId,
        me,
        actorUserId,
        booking,
        saved,
      });

      return saved;
    });

    return toLeaveRequestDto(updated);
  }

  private async recordCancellationNoticeInTx(
    tx: Prisma.TransactionClient,
    params: {
      tenantId: string;
      me: { id: string } | null;
      actorUserId: string | null;
      booking: {
        status: LeaveRequestStatus;
        employee?: { user_id: string | null } | null;
      };
      saved: {
        id: string;
        employee_id: string;
        start_on: Date;
        end_on: Date;
        cancel_reason: string | null;
      };
    },
  ): Promise<void> {
    const { tenantId, me, actorUserId, booking, saved } = params;
    if (me && booking.status === LeaveRequestStatus.BOOKED) {
      await recordLeaveNoticeInTx(tx, {
        tenantId,
        leaveRequestId: saved.id,
        employeeId: saved.employee_id,
        scope: LeaveNoticeScope.MANAGER,
        kind: LeaveNoticeKind.CANCELLED_BY_EMPLOYEE,
        startOn: saved.start_on,
        endOn: saved.end_on,
        reason: saved.cancel_reason,
      });
      return;
    }
    const isSelfManagedByOffice =
      !me &&
      (!booking.employee?.user_id || actorUserId !== booking.employee.user_id);
    if (isSelfManagedByOffice) {
      await recordLeaveNoticeInTx(tx, {
        tenantId,
        leaveRequestId: saved.id,
        employeeId: saved.employee_id,
        scope: LeaveNoticeScope.EMPLOYEE,
        kind: LeaveNoticeKind.CANCELLED_BY_OFFICE,
        startOn: saved.start_on,
        endOn: saved.end_on,
        reason: saved.cancel_reason,
      });
    }
  }

  async listTeamLeave(
    query: QueryHrLeaveDto,
  ): Promise<LeaveRequestResponseDto[]> {
    const user = this.tenantContext.getAuthenticatedUser();
    if (user?.role === 'TECH') {
      throw new ForbiddenException('Tech role cannot view team leave');
    }

    const tenantId = await this.tenantContext.getTenantId();
    const canManageLeave = await callerHoldsPermission(
      this.tenantContext,
      this.permissionResolver,
      'hr.leave.update',
    );
    const myEmployeeId = canManageLeave
      ? null
      : await this.resolveOptionalEmployeeId(tenantId);
    const where: Prisma.LeaveRequestWhereInput = {
      tenant_id: tenantId,
    };

    if (this.siteContext) {
      const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
      const refDate = query.to ? toUtcDateOnly(query.to) : new Date();
      const authorizedIds = await loadAuthorizedEmployeeIds(
        this.prisma,
        tenantId,
        authorizedSiteIds,
        refDate,
        query.employeeId ? [query.employeeId] : undefined,
      );
      if (
        myEmployeeId &&
        (!query.employeeId || query.employeeId === myEmployeeId)
      ) {
        if (!authorizedIds.includes(myEmployeeId)) {
          authorizedIds.push(myEmployeeId);
        }
      }
      if (authorizedIds.length === 0) {
        return [];
      }
      where.employee_id = { in: authorizedIds };
    } else if (query.employeeId) {
      where.employee_id = query.employeeId;
    }

    if (query.from && query.to) {
      where.start_on = { lte: toUtcDateOnly(query.to) };
      where.end_on = { gte: toUtcDateOnly(query.from) };
    } else if (query.from) {
      where.end_on = { gte: toUtcDateOnly(query.from) };
    } else if (query.to) {
      where.start_on = { lte: toUtcDateOnly(query.to) };
    }

    const rows = await this.prisma.leaveRequest.findMany({
      where,
      orderBy: [{ start_on: 'asc' }],
      include: {
        employee: {
          select: { id: true, name: true, role: true },
        },
      },
    });

    // A colleague's open or rejected request is no absence, and its status would give away vacation.
    const isColleague = (row: (typeof rows)[number]) =>
      !canManageLeave && row.employee_id !== myEmployeeId;
    return rows
      .filter((row) => !isColleague(row) || row.status === 'BOOKED')
      .map((row) =>
        toLeaveRequestDto(row, { maskColleague: isColleague(row) }),
      );
  }

  async updateLeave(
    id: string,
    dto: UpdateLeaveRequestDto,
  ): Promise<LeaveRequestResponseDto> {
    this.identityService.assertOwnerAdmin();
    const tenantId = await this.tenantContext.getTenantId();

    const existing = await this.prisma.leaveRequest.findFirst({
      where: { id, tenant_id: tenantId },
      include: { employee: true },
    });
    if (!existing) {
      throw new NotFoundException(`Leave request ${id} not found`);
    }

    validateLeaveTransition(existing.status, 'update');

    const startOnStr = dto.startOn ?? formatUtcDateOnly(existing.start_on);
    const endOnStr = dto.endOn ?? formatUtcDateOnly(existing.end_on);

    const range = validateDateRange(startOnStr, endOnStr);
    assertNotBeforeHireDate(existing.employee.hired_on, startOnStr);

    const leaveType = dto.leaveType ?? existing.leave_type;
    // A half day only stays a half day while the booking is a single day.
    const dayPart = resolveDayPart(
      dto.dayPart ?? existing.day_part,
      startOnStr,
      endOnStr,
    );
    const minutesCharged = applyDayPart(
      await this.computeChargeableMinutes(
        tenantId,
        existing.employee_id,
        range,
      ),
      dayPart,
    );

    const actorUserId = await this.resolvePostgresUserId();
    const country = await loadLeaveCountry(this.prisma, tenantId);
    const updated = await this.prisma.$transaction(async (tx) => {
      await lockEmployeeForLeave(tx, tenantId, existing.employee_id);

      // Re-check under the lock: a parallel request may have cancelled it.
      const current = await tx.leaveRequest.findFirst({
        where: { id: existing.id, tenant_id: tenantId },
        select: { status: true },
      });
      if (!current) {
        throw new NotFoundException(`Leave request ${id} not found`);
      }
      validateLeaveTransition(current.status, 'update');

      await this.assertNoOverlap(
        tx,
        tenantId,
        existing.employee_id,
        range,
        existing.id,
        // A new type is a new booking on these days: it may not share them with the counterpart.
        leaveType === existing.leave_type
          ? sickOnVacationFilter(existing)
          : undefined,
      );

      if (deductsFromBalance(leaveType)) {
        const balance = await this.getOrUpsertBalance(
          tx,
          tenantId,
          existing.employee_id,
          range.year,
          existing.employee.annual_leave_minutes,
        );

        await this.assertSufficientBalance(
          tx,
          tenantId,
          existing.employee_id,
          range.year,
          entitledBalance(
            balance,
            existing.employee.hired_on,
            range.year,
            country,
          ),
          minutesCharged,
          existing.id,
        );
      }

      const saved = await this.executeLeaveUpdate(tx, tenantId, existing.id, {
        range,
        minutesCharged,
        dayPart,
        leaveType,
        note: dto.note,
      });

      if (
        !existing.employee.user_id ||
        actorUserId !== existing.employee.user_id
      ) {
        await recordLeaveNoticeInTx(tx, {
          tenantId,
          leaveRequestId: saved.id,
          employeeId: saved.employee_id,
          scope: LeaveNoticeScope.EMPLOYEE,
          kind: LeaveNoticeKind.UPDATED,
          startOn: saved.start_on,
          endOn: saved.end_on,
        });
      }

      return saved;
    });

    return toLeaveRequestDto(updated);
  }

  async patchLeaveBalance(
    employeeId: string,
    dto: PatchLeaveBalanceDto,
  ): Promise<LeaveBalanceResponseDto> {
    this.identityService.assertOwnerAdmin();
    const tenantId = await this.tenantContext.getTenantId();

    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, tenant_id: tenantId },
    });
    if (!employee) {
      throw new NotFoundException(`Employee ${employeeId} not found`);
    }

    const calendar = await this.workdayService.loadTenantCalendar(tenantId);
    const currentYear = Number(
      formatLocalDate(new Date(), calendar.timezone).slice(0, 4),
    );

    const result = await this.applyLeaveBalanceAdjustment({
      tenantId,
      employeeId,
      year: dto.year,
      currentYear,
      allowanceMinutes: dto.allowanceMinutes,
      carryoverMinutes: dto.carryoverMinutes,
      hiredOn: employee.hired_on,
    });
    const { balance: saved, remainingMinutes } = result;

    return {
      id: saved.id,
      employeeId: saved.employee_id,
      year: saved.year,
      allowanceMinutes: saved.allowance_minutes,
      carryoverMinutes: saved.carryover_minutes,
      remainingMinutes,
      warnings: remainingMinutes < 0 ? [LEAVE_BALANCE_NEGATIVE] : [],
      createdAt: saved.createdAt,
      updatedAt: saved.updatedAt,
    };
  }

  async getLeaveSettings(): Promise<LeaveSettingsDto> {
    const tenantId = await this.tenantContext.getTenantId();
    return { requiresApproval: await this.requiresApproval(tenantId) };
  }

  async updateLeaveSettings(dto: LeaveSettingsDto): Promise<LeaveSettingsDto> {
    this.identityService.assertOwnerAdmin();
    const tenantId = await this.tenantContext.getTenantId();
    const updated = await this.prisma.tenant.update({
      where: { id: tenantId },
      data: { leave_requires_approval: dto.requiresApproval },
      select: { leave_requires_approval: true },
    });
    return { requiresApproval: updated.leave_requires_approval };
  }

  /** Open requests awaiting a decision (OWNER/ADMIN), oldest first. */
  async listPendingLeave(): Promise<LeaveRequestResponseDto[]> {
    this.identityService.assertOwnerAdmin();
    const tenantId = await this.tenantContext.getTenantId();
    const where: Prisma.LeaveRequestWhereInput = {
      tenant_id: tenantId,
      status: LeaveRequestStatus.REQUESTED,
    };
    if (this.siteContext) {
      const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
      const authorizedIds = await loadAuthorizedEmployeeIds(
        this.prisma,
        tenantId,
        authorizedSiteIds,
        new Date(),
      );
      if (authorizedIds.length === 0) {
        return [];
      }
      where.employee_id = { in: authorizedIds };
    }
    const rows = await this.prisma.leaveRequest.findMany({
      where,
      orderBy: [{ start_on: 'asc' }, { createdAt: 'asc' }],
      include: { employee: { select: { id: true, name: true, role: true } } },
    });
    return rows.map((row) => toLeaveRequestDto(row));
  }

  async approveLeave(id: string): Promise<LeaveRequestResponseDto> {
    return this.decideLeave(id, {
      status: LeaveRequestStatus.BOOKED,
      reject_reason: null,
    });
  }

  async rejectLeave(
    id: string,
    dto: RejectLeaveDto,
  ): Promise<LeaveRequestResponseDto> {
    const reason = dto.reason?.trim();
    if (!reason) {
      throw new BadRequestException({
        code: LEAVE_ERROR_CODES.REJECT_REASON_REQUIRED,
        message: 'A reason is required to reject leave',
      });
    }
    return this.decideLeave(id, {
      status: LeaveRequestStatus.REJECTED,
      reject_reason: reason,
    });
  }

  private async decideLeave(
    id: string,
    data: { status: LeaveRequestStatus; reject_reason: string | null },
  ): Promise<LeaveRequestResponseDto> {
    this.identityService.assertOwnerAdmin();
    const tenantId = await this.tenantContext.getTenantId();
    const decidedByUserId = await this.resolvePostgresUserId();

    const row = await this.prisma.$transaction(async (tx) => {
      // Compare-and-set: only an open request can be decided, exactly once.
      const result = await tx.leaveRequest.updateMany({
        where: {
          id,
          tenant_id: tenantId,
          status: LeaveRequestStatus.REQUESTED,
        },
        data: {
          ...data,
          decided_by_user_id: decidedByUserId,
          decided_at: new Date(),
        },
      });
      const found = await tx.leaveRequest.findFirst({
        where: { id, tenant_id: tenantId },
        include: { employee: { select: { id: true, name: true, role: true } } },
      });
      if (!found) {
        throw new NotFoundException(`Leave request ${id} not found`);
      }
      if (result.count === 0) {
        throw new ConflictException({
          code: LEAVE_ERROR_CODES.NOT_PENDING,
          message: 'Leave request is not awaiting a decision',
        });
      }
      await recordLeaveNoticeInTx(tx, {
        tenantId,
        leaveRequestId: found.id,
        employeeId: found.employee_id,
        scope: LeaveNoticeScope.EMPLOYEE,
        kind:
          data.status === LeaveRequestStatus.BOOKED
            ? LeaveNoticeKind.APPROVED
            : LeaveNoticeKind.REJECTED,
        startOn: found.start_on,
        endOn: found.end_on,
        reason: data.reject_reason,
      });
      return found;
    });
    return toLeaveRequestDto(row);
  }

  async listMyLeaveNotices(): Promise<LeaveNoticeResponseDto[]> {
    const me = await this.identityService.resolveMe();
    const tenantId = await this.tenantContext.getTenantId();
    const rows = await this.prisma.leaveNotice.findMany({
      where: {
        tenant_id: tenantId,
        employee_id: me.id,
        scope: LeaveNoticeScope.EMPLOYEE,
        read_at: null,
      },
      orderBy: [{ createdAt: 'desc' }],
    });
    return rows.map((row) => toLeaveNoticeDto(row));
  }

  async markMyLeaveNoticeRead(id: string): Promise<void> {
    const me = await this.identityService.resolveMe();
    const tenantId = await this.tenantContext.getTenantId();
    const result = await this.prisma.leaveNotice.updateMany({
      where: {
        id,
        tenant_id: tenantId,
        employee_id: me.id,
        scope: LeaveNoticeScope.EMPLOYEE,
        read_at: null,
      },
      data: { read_at: new Date() },
    });
    if (result.count === 0) {
      const exists = await this.prisma.leaveNotice.findFirst({
        where: {
          id,
          tenant_id: tenantId,
          employee_id: me.id,
          scope: LeaveNoticeScope.EMPLOYEE,
        },
        select: { id: true },
      });
      if (!exists) {
        throw new NotFoundException(`Leave notice ${id} not found`);
      }
    }
  }

  async listManagerLeaveNotices(): Promise<LeaveNoticeResponseDto[]> {
    this.identityService.assertOwnerAdmin();
    const tenantId = await this.tenantContext.getTenantId();
    const rows = await this.prisma.leaveNotice.findMany({
      where: {
        tenant_id: tenantId,
        scope: LeaveNoticeScope.MANAGER,
        read_at: null,
      },
      orderBy: [{ createdAt: 'desc' }],
      include: { employee: { select: { name: true } } },
    });
    return rows.map((row) => toLeaveNoticeDto(row));
  }

  async markManagerLeaveNoticeRead(id: string): Promise<void> {
    this.identityService.assertOwnerAdmin();
    const tenantId = await this.tenantContext.getTenantId();
    const result = await this.prisma.leaveNotice.updateMany({
      where: {
        id,
        tenant_id: tenantId,
        scope: LeaveNoticeScope.MANAGER,
        read_at: null,
      },
      data: { read_at: new Date() },
    });
    if (result.count === 0) {
      const exists = await this.prisma.leaveNotice.findFirst({
        where: {
          id,
          tenant_id: tenantId,
          scope: LeaveNoticeScope.MANAGER,
        },
        select: { id: true },
      });
      if (!exists) {
        throw new NotFoundException(`Leave notice ${id} not found`);
      }
    }
  }

  private async requiresApproval(tenantId: string): Promise<boolean> {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { leave_requires_approval: true },
    });
    return tenant?.leave_requires_approval ?? false;
  }

  // ── Private helpers ───────────────────────────────────────────────────────

  private async applyLeaveBalanceAdjustment(
    input: LeaveBalanceAdjustmentInput,
  ) {
    const {
      tenantId,
      employeeId,
      year,
      currentYear,
      allowanceMinutes,
      carryoverMinutes,
      hiredOn,
    } = input;

    const country = await loadLeaveCountry(this.prisma, tenantId);
    return this.prisma.$transaction(async (tx) => {
      // Same lock order as bookings and the schedule conversion: employee first, then balance.
      const annualMinutes = await lockAnnualLeaveMinutes(
        tx,
        tenantId,
        employeeId,
      );

      const balance = await tx.employeeLeaveBalance.upsert({
        where: {
          tenant_id_employee_id_year: {
            tenant_id: tenantId,
            employee_id: employeeId,
            year,
          },
        },
        create: {
          tenant_id: tenantId,
          employee_id: employeeId,
          year,
          allowance_minutes: allowanceMinutes ?? annualMinutes,
          carryover_minutes: carryoverMinutes ?? 0,
        },
        update: {
          ...(allowanceMinutes !== undefined && {
            allowance_minutes:
              year === currentYear
                ? currentYearAllowanceChange(annualMinutes, allowanceMinutes)
                : allowanceMinutes,
          }),
          ...(carryoverMinutes !== undefined && {
            carryover_minutes: carryoverMinutes,
          }),
        },
      });

      if (year === currentYear && allowanceMinutes !== undefined) {
        const updatedEmployee = await tx.employee.updateMany({
          where: { id: employeeId, tenant_id: tenantId },
          data: { annual_leave_minutes: allowanceMinutes },
        });
        if (updatedEmployee.count === 0) {
          throw new NotFoundException(`Employee ${employeeId} not found`);
        }
      }

      const booked = await this.sumBookedMinutes(
        tx,
        tenantId,
        employeeId,
        year,
      );
      const remainingMinutes = calculateRemainingLeaveMinutes(
        entitledAllowanceMinutes(
          balance.allowance_minutes,
          hiredOn,
          year,
          country,
        ),
        balance.carryover_minutes,
        booked,
      );

      return { balance, remainingMinutes };
    });
  }

  private async executeLeaveUpdate(
    db: LeaveDb,
    tenantId: string,
    leaveId: string,
    change: {
      range: ValidatedDateRange;
      minutesCharged: number;
      dayPart: LeaveDayPart;
      leaveType: LeaveType;
      note?: string;
    },
  ) {
    const { range, minutesCharged, dayPart, leaveType, note } = change;
    return db.leaveRequest.update({
      where: {
        tenant_id_id: {
          tenant_id: tenantId,
          id: leaveId,
        },
      },
      data: {
        start_on: range.startOnDate,
        end_on: range.endOnDate,
        minutes_charged: minutesCharged,
        day_part: dayPart,
        leave_type: leaveType,
        ...(note !== undefined && { note: note?.trim() || null }),
      },
      include: {
        employee: {
          select: { id: true, name: true, role: true },
        },
      },
    });
  }

  /**
   * Loads the tenant calendar and counts chargeable working minutes for the
   * given employee across the validated range. Throws 400 when the range
   * contains zero chargeable minutes.
   */
  private async computeChargeableMinutes(
    tenantId: string,
    employeeId: string,
    range: ValidatedDateRange,
  ): Promise<number> {
    const calendar = await this.workdayService.loadTenantCalendar(tenantId);
    const minutesCharged = await this.workdayService.countChargeableMinutes(
      tenantId,
      employeeId,
      range.startOnStr,
      range.endOnStr,
      calendar.timezone,
      calendar.openingHours,
      calendar.holidays,
    );

    if (minutesCharged === 0) {
      throw new BadRequestException({
        code: LEAVE_ERROR_CODES.NO_WORKDAYS,
        message: 'Leave range contains zero chargeable minutes',
      });
    }

    return minutesCharged;
  }

  /**
   * Charges each year part; parts without workdays are dropped. Throws 400
   * when no part has chargeable minutes.
   */
  private async chargeableParts(
    tenantId: string,
    employeeId: string,
    ranges: ValidatedDateRange[],
    dayPart: LeaveDayPart,
  ): Promise<Array<{ range: ValidatedDateRange; minutesCharged: number }>> {
    const calendar = await this.workdayService.loadTenantCalendar(tenantId);
    const parts: Array<{ range: ValidatedDateRange; minutesCharged: number }> =
      [];
    for (const range of ranges) {
      const fullMinutes = await this.workdayService.countChargeableMinutes(
        tenantId,
        employeeId,
        range.startOnStr,
        range.endOnStr,
        calendar.timezone,
        calendar.openingHours,
        calendar.holidays,
      );
      const minutesCharged = applyDayPart(fullMinutes, dayPart);
      if (minutesCharged > 0) parts.push({ range, minutesCharged });
    }
    if (parts.length === 0) {
      throw new BadRequestException({
        code: LEAVE_ERROR_CODES.NO_WORKDAYS,
        message: 'Leave range contains zero chargeable minutes',
      });
    }
    return parts;
  }

  /**
   * Checks that no other BOOKED leave for the employee overlaps with the
   * given range. When excludeId is provided that booking is excluded from
   * the check (used during updates).
   */
  async assertNoOverlap(
    db: LeaveDb,
    tenantId: string,
    employeeId: string,
    range: Pick<ValidatedDateRange, 'startOnDate' | 'endOnDate'>,
    excludeId?: string,
    filter?: Prisma.LeaveRequestWhereInput,
  ): Promise<void> {
    const overlapping = await db.leaveRequest.findFirst({
      where: {
        tenant_id: tenantId,
        employee_id: employeeId,
        status: { in: ACTIVE_LEAVE_STATUSES },
        ...(excludeId && { id: { not: excludeId } }),
        start_on: { lte: range.endOnDate },
        end_on: { gte: range.startOnDate },
        ...filter,
      },
    });
    if (overlapping) {
      throw new ConflictException({
        code: LEAVE_ERROR_CODES.OVERLAP,
        message: 'Leave booking overlaps with an existing booking',
        startOn: formatUtcDateOnly(overlapping.start_on),
        endOn: formatUtcDateOnly(overlapping.end_on),
      });
    }
  }

  /** The employee of this tenant, or 404. */
  async requireEmployee(tenantId: string, employeeId: string) {
    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, tenant_id: tenantId },
    });
    if (!employee) {
      throw new NotFoundException(`Employee ${employeeId} not found`);
    }
    return employee;
  }

  /** Throws 409 unless the remaining leave of the year covers the minutes. */
  async assertVacationCovered(
    tx: Prisma.TransactionClient,
    input: {
      tenantId: string;
      employeeId: string;
      year: number;
      minutes: number;
    },
  ): Promise<void> {
    const { tenantId, employeeId, year, minutes } = input;
    const employee = await tx.employee.findFirstOrThrow({
      where: { id: employeeId, tenant_id: tenantId },
      select: { annual_leave_minutes: true, hired_on: true },
    });
    const balance = await this.getOrUpsertBalance(
      tx,
      tenantId,
      employeeId,
      year,
      employee.annual_leave_minutes,
    );
    const country = await loadLeaveCountry(this.prisma, tenantId);
    await this.assertSufficientBalance(
      tx,
      tenantId,
      employeeId,
      year,
      entitledBalance(balance, employee.hired_on, year, country),
      minutes,
    );
  }

  /**
   * Checks that minutesCharged does not exceed the employee's remaining
   * leave for the year. When excludeId is provided that booking's minutes
   * are excluded from the already-booked total (used during updates).
   */
  private async assertSufficientBalance(
    db: LeaveDb,
    tenantId: string,
    employeeId: string,
    year: number,
    balance: { allowance_minutes: number; carryover_minutes: number },
    minutesCharged: number,
    excludeId?: string,
  ): Promise<void> {
    const alreadyBooked = await this.sumBookedMinutes(
      db,
      tenantId,
      employeeId,
      year,
      excludeId,
    );
    const remaining = calculateRemainingLeaveMinutes(
      balance.allowance_minutes,
      balance.carryover_minutes,
      alreadyBooked,
    );

    if (minutesCharged > remaining) {
      throw new ConflictException({
        code: LEAVE_ERROR_CODES.INSUFFICIENT_BALANCE,
        message: 'Not enough remaining leave time',
        requestedHours: minutesToHours(minutesCharged),
        remainingHours: minutesToHours(Math.max(remaining, 0)),
      });
    }
  }

  private async sumBookedMinutes(
    db: LeaveDb,
    tenantId: string,
    employeeId: string,
    year: number,
    excludeId?: string,
  ): Promise<number> {
    const aggregate = await db.leaveRequest.aggregate({
      where: {
        tenant_id: tenantId,
        employee_id: employeeId,
        status: { in: ACTIVE_LEAVE_STATUSES },
        leave_type: LeaveType.VACATION,
        ...(excludeId && { id: { not: excludeId } }),
        start_on: {
          gte: new Date(Date.UTC(year, 0, 1)),
          lt: new Date(Date.UTC(year + 1, 0, 1)),
        },
      },
      _sum: { minutes_charged: true },
    });
    return aggregate._sum.minutes_charged ?? 0;
  }

  /**
   * What counts against the leave earned since hire. In the year after the hire year that includes the
   * vacation of the hire year and of earlier parts of this request; its carryover is that same leave.
   */
  private async usageAgainstAccrual(input: {
    tenantId: string;
    employeeId: string;
    hiredOn: Date | null;
    year: number;
    bookedMinutes: number;
    carryoverMinutes: number;
    earlierParts: LeavePreviewPartDto[];
    excludeId?: string;
  }): Promise<{ bookedMinutes: number; carryoverMinutes: number }> {
    const { hiredOn, year, bookedMinutes, carryoverMinutes } = input;
    if (!hiredOn || year !== hiredOn.getUTCFullYear() + 1) {
      return { bookedMinutes, carryoverMinutes };
    }
    const hireYearMinutes = await this.sumBookedMinutes(
      this.prisma,
      input.tenantId,
      input.employeeId,
      year - 1,
      input.excludeId,
    );
    const requestedMinutes = input.earlierParts.reduce(
      (sum, part) => sum + part.minutesCharged,
      0,
    );
    return {
      bookedMinutes: bookedMinutes + hireYearMinutes + requestedMinutes,
      carryoverMinutes: 0,
    };
  }

  private async createLeaveBooking(
    input: CreateLeaveBookingInput,
  ): Promise<LeaveRequestResponseDto> {
    const {
      tenantId,
      employeeId,
      annualLeaveMinutes,
      hiredOn,
      startOnStr,
      endOnStr,
      note,
      leaveType,
      createdByUserId,
      status = LeaveRequestStatus.BOOKED,
    } = input;
    const dayPart = resolveDayPart(input.dayPart, startOnStr, endOnStr);

    const ranges = splitDateRangeByYear(startOnStr, endOnStr);
    assertNotBeforeHireDate(hiredOn, startOnStr);

    const parts = await this.chargeableParts(
      tenantId,
      employeeId,
      ranges,
      dayPart,
    );

    const country = await loadLeaveCountry(this.prisma, tenantId);
    const created = await this.prisma.$transaction(async (tx) => {
      await lockEmployeeForLeave(tx, tenantId, employeeId);

      const rows = [];
      for (const { range, minutesCharged } of parts) {
        await this.assertNoOverlap(tx, tenantId, employeeId, range);

        if (deductsFromBalance(leaveType)) {
          const balance = await this.getOrUpsertBalance(
            tx,
            tenantId,
            employeeId,
            range.year,
            annualLeaveMinutes,
          );

          await this.assertSufficientBalance(
            tx,
            tenantId,
            employeeId,
            range.year,
            entitledBalance(balance, hiredOn, range.year, country),
            minutesCharged,
          );
        }

        const createdRow = await tx.leaveRequest.create({
          data: {
            tenant_id: tenantId,
            employee_id: employeeId,
            start_on: range.startOnDate,
            end_on: range.endOnDate,
            status,
            leave_type: leaveType,
            minutes_charged: minutesCharged,
            day_part: dayPart,
            note: note?.trim() || null,
            created_by_user_id: createdByUserId,
          },
          include: {
            employee: {
              select: { id: true, name: true, role: true },
            },
          },
        });
        if (status === LeaveRequestStatus.REQUESTED) {
          await recordLeaveRequestedOutboxInTx(tx, {
            tenantId,
            leaveRequestId: createdRow.id,
            employeeId,
            startOn: range.startOnDate,
            endOn: range.endOnDate,
          });
        }
        rows.push(createdRow);
      }
      return rows[0];
    });

    return toLeaveRequestDto(created);
  }

  private async getOrUpsertBalance(
    db: LeaveDb,
    tenantId: string,
    employeeId: string,
    year: number,
    defaultAllowance: number,
  ) {
    return db.employeeLeaveBalance.upsert({
      where: {
        tenant_id_employee_id_year: {
          tenant_id: tenantId,
          employee_id: employeeId,
          year,
        },
      },
      create: {
        tenant_id: tenantId,
        employee_id: employeeId,
        year,
        allowance_minutes: defaultAllowance,
        carryover_minutes: 0,
      },
      update: {},
    });
  }

  private async resolveOptionalEmployeeId(
    tenantId: string,
  ): Promise<string | null> {
    const user = this.tenantContext.getAuthenticatedUser();
    if (!user?.userId && !user?.email) {
      return null;
    }

    const employee = await this.prisma.employee.findFirst({
      where: {
        tenant_id: tenantId,
        is_active: true,
        user: {
          OR: [
            ...(user.userId ? [{ firebaseUid: user.userId }] : []),
            ...(user.email ? [{ email: user.email }] : []),
          ],
        },
      },
      select: { id: true },
    });

    return employee?.id ?? null;
  }

  async resolvePostgresUserId(): Promise<string | null> {
    const user = this.tenantContext.getAuthenticatedUser();
    if (!user?.userId && !user?.email) {
      return null;
    }

    const dbUser = await this.prisma.user.findFirst({
      where: {
        OR: [
          ...(user.userId ? [{ firebaseUid: user.userId }] : []),
          ...(user.email ? [{ email: user.email }] : []),
        ],
      },
      select: { id: true },
    });

    return dbUser?.id ?? null;
  }

  private toDto = toLeaveRequestDto;
}
