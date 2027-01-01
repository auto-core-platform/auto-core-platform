import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  LeaveNoticeKind,
  LeaveNoticeScope,
  LeaveRequestStatus,
  LeaveType,
  type LeaveRequest,
  type Prisma,
} from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  SickInterruptionDto,
  SickInterruptionResponseDto,
  SickInterruptionUndoDto,
} from './dto/hr-leave-sick.dto.js';
import { HrIdentityService } from './hr-identity.service.js';
import { HrSiteScopeService } from './hr-site-scope.service.js';
import { recordLeaveNoticeInTx } from './hr-leave-notices.helper.js';
import {
  isUndoable,
  sickOnVacationFilter,
  vacationRemainders,
} from './hr-leave-sick.helpers.js';
import {
  ACTIVE_LEAVE_STATUSES,
  assertNotBeforeHireDate,
  formatUtcDateOnly,
  LEAVE_ERROR_CODES,
  lockEmployeeForLeave,
  splitDateRangeByYear,
  toLeaveRequestDto,
  toUtcDateOnly,
  type ValidatedDateRange,
} from './hr-leave.helpers.js';
import { HrLeaveService } from './hr-leave.service.js';
import { HrWorkdayService } from './hr-workday.service.js';

type CountMinutes = (startOn: string, endOn: string) => Promise<number>;

type Booking = {
  tenantId: string;
  employee: { id: string; user_id: string | null };
  actorUserId: string | null;
};

const EMPLOYEE_SELECT = {
  employee: { select: { id: true, name: true, role: true } },
} as const;

function undoNotPossible(): ConflictException {
  return new ConflictException({
    code: LEAVE_ERROR_CODES.SICK_UNDO_NOT_POSSIBLE,
    message: 'The sick leave was changed afterwards and cannot be undone',
  });
}

/** AUT-3088: sickness during booked vacation, in one step. */
@Injectable()
export class HrLeaveSickService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly identityService: HrIdentityService,
    private readonly workdayService: HrWorkdayService,
    private readonly leaveService: HrLeaveService,
    private readonly siteScope: HrSiteScopeService,
  ) {}

  /** Books the sick leave over the vacation and, if credited, splits the vacation around it. All or nothing. */
  async interrupt(
    dto: SickInterruptionDto,
  ): Promise<SickInterruptionResponseDto> {
    this.identityService.assertOwnerAdmin();
    const tenantId = await this.tenantContext.getTenantId();
    const employee = await this.leaveService.requireEmployee(
      tenantId,
      dto.employeeId,
    );
    const ranges = splitDateRangeByYear(dto.startOn, dto.endOn);
    assertNotBeforeHireDate(employee.hired_on, dto.startOn);
    const count = await this.minuteCounter(tenantId, employee.id);
    const sickParts = await this.sickParts(ranges, count);
    const booking: Booking = {
      tenantId,
      employee,
      actorUserId: await this.leaveService.resolvePostgresUserId(),
    };

    return this.prisma.$transaction(async (tx) => {
      await lockEmployeeForLeave(tx, tenantId, employee.id);
      const vacations = await this.bookedVacations(tx, booking, dto);

      const split = dto.creditVacation
        ? await this.splitVacations(tx, booking, vacations, dto, count)
        : { replaced: [], created: [], creditedMinutes: 0 };

      const sick = [];
      for (const { range, minutes } of sickParts) {
        sick.push(
          await tx.leaveRequest.create({
            data: {
              tenant_id: tenantId,
              employee_id: employee.id,
              start_on: range.startOnDate,
              end_on: range.endOnDate,
              leave_type: LeaveType.SICK,
              minutes_charged: minutes,
              note: dto.note?.trim() || null,
              created_by_user_id: booking.actorUserId,
            },
            include: EMPLOYEE_SELECT,
          }),
        );
      }

      return {
        sickLeave: toLeaveRequestDto(sick[0]),
        creditedMinutes: split.creditedMinutes,
        undo: {
          sickLeaveIds: sick.map((row) => row.id),
          replacedLeaveIds: split.replaced,
          createdLeaveIds: split.created,
        },
      };
    });
  }

  async undo(dto: SickInterruptionUndoDto): Promise<void> {
    this.identityService.assertOwnerAdmin();
    const tenantId = await this.tenantContext.getTenantId();
    const first = await this.prisma.leaveRequest.findFirst({
      where: { id: dto.sickLeaveIds[0], tenant_id: tenantId },
      include: { employee: true },
    });
    if (!first) {
      throw new NotFoundException('Leave request not found');
    }
    await this.siteScope.assertEmployee(
      first.employee_id,
      () => new NotFoundException('Leave request not found'),
    );
    const booking: Booking = {
      tenantId,
      employee: first.employee,
      actorUserId: await this.leaveService.resolvePostgresUserId(),
    };

    await this.prisma.$transaction(async (tx) => {
      await lockEmployeeForLeave(tx, tenantId, first.employee_id);
      const load = (ids: string[]) =>
        tx.leaveRequest.findMany({
          where: { tenant_id: tenantId, id: { in: ids } },
        });
      const sick = await load(dto.sickLeaveIds);
      const replaced = await load(dto.replacedLeaveIds);
      const created = await load(dto.createdLeaveIds);
      const expected = {
        sick: dto.sickLeaveIds.length,
        replaced: dto.replacedLeaveIds.length,
        created: dto.createdLeaveIds.length,
      };
      if (!isUndoable({ sick, replaced, created, expected })) {
        throw undoNotPossible();
      }
      for (const row of [...sick, ...created]) {
        await this.setStatus(tx, tenantId, row.id, 'CANCELLED');
      }
      for (const vacation of replaced) {
        await this.restoreVacation(tx, booking, vacation);
      }
    });
  }

  private async restoreVacation(
    tx: Prisma.TransactionClient,
    booking: Booking,
    vacation: LeaveRequest,
  ): Promise<void> {
    const { tenantId, employee } = booking;
    const range = {
      startOnDate: vacation.start_on,
      endOnDate: vacation.end_on,
    };
    // An earlier uncredited sick leave inside this vacation was there before and stays.
    await this.leaveService.assertNoOverlap(
      tx,
      tenantId,
      employee.id,
      range,
      undefined,
      sickOnVacationFilter(vacation),
    );
    await this.leaveService.assertVacationCovered(tx, {
      tenantId,
      employeeId: employee.id,
      year: vacation.start_on.getUTCFullYear(),
      minutes: vacation.minutes_charged,
    });
    await this.setStatus(tx, tenantId, vacation.id, 'BOOKED');
    await this.notifyEmployee(tx, booking, vacation);
  }

  private async setStatus(
    tx: Prisma.TransactionClient,
    tenantId: string,
    id: string,
    status: LeaveRequestStatus,
  ): Promise<void> {
    await tx.leaveRequest.update({
      where: { tenant_id_id: { tenant_id: tenantId, id } },
      data: { status },
    });
  }

  /** The booked vacations under the sick days. Any other absence there is a normal overlap. */
  private async bookedVacations(
    tx: Prisma.TransactionClient,
    { tenantId, employee }: Booking,
    sick: { startOn: string; endOn: string },
  ): Promise<LeaveRequest[]> {
    const overlapping = await tx.leaveRequest.findMany({
      where: {
        tenant_id: tenantId,
        employee_id: employee.id,
        status: { in: ACTIVE_LEAVE_STATUSES },
        start_on: { lte: toUtcDateOnly(sick.endOn) },
        end_on: { gte: toUtcDateOnly(sick.startOn) },
      },
      orderBy: [{ start_on: 'asc' }],
    });
    const other = overlapping.find(
      (row) =>
        row.leave_type !== LeaveType.VACATION ||
        row.status !== LeaveRequestStatus.BOOKED,
    );
    if (other) {
      throw new ConflictException({
        code: LEAVE_ERROR_CODES.OVERLAP,
        message: 'Leave booking overlaps with an existing booking',
        startOn: formatUtcDateOnly(other.start_on),
        endOn: formatUtcDateOnly(other.end_on),
      });
    }
    if (overlapping.length === 0) {
      throw new ConflictException({
        code: LEAVE_ERROR_CODES.SICK_NO_VACATION,
        message: 'No booked vacation in this period',
      });
    }
    return overlapping;
  }

  /**
   * Cancels each vacation and books what is left of it. The parts keep their share of the originally charged
   * minutes, which may differ from today's schedule.
   */
  private async splitVacations(
    tx: Prisma.TransactionClient,
    booking: Booking,
    vacations: LeaveRequest[],
    sick: { startOn: string; endOn: string },
    count: CountMinutes,
  ) {
    const { tenantId, employee } = booking;
    const replaced: string[] = [];
    const created: string[] = [];
    let creditedMinutes = 0;
    for (const vacation of vacations) {
      const startOn = formatUtcDateOnly(vacation.start_on);
      const endOn = formatUtcDateOnly(vacation.end_on);
      const fullMinutes = await count(startOn, endOn);
      await this.setStatus(tx, tenantId, vacation.id, 'CANCELLED');
      replaced.push(vacation.id);
      creditedMinutes += vacation.minutes_charged;

      for (const part of vacationRemainders({ startOn, endOn }, sick)) {
        const partMinutes = await count(part.startOn, part.endOn);
        if (partMinutes === 0 || fullMinutes === 0) continue;
        const minutes = Math.round(
          (vacation.minutes_charged * partMinutes) / fullMinutes,
        );
        const row = await tx.leaveRequest.create({
          data: {
            tenant_id: tenantId,
            employee_id: employee.id,
            start_on: toUtcDateOnly(part.startOn),
            end_on: toUtcDateOnly(part.endOn),
            leave_type: LeaveType.VACATION,
            minutes_charged: minutes,
            note: vacation.note,
            created_by_user_id: vacation.created_by_user_id,
          },
        });
        created.push(row.id);
        creditedMinutes -= minutes;
      }
      await this.notifyEmployee(tx, booking, vacation);
    }
    return { replaced, created, creditedMinutes };
  }

  private async notifyEmployee(
    tx: Prisma.TransactionClient,
    { tenantId, employee, actorUserId }: Booking,
    vacation: LeaveRequest,
  ): Promise<void> {
    if (employee.user_id && actorUserId === employee.user_id) return;
    await recordLeaveNoticeInTx(tx, {
      tenantId,
      leaveRequestId: vacation.id,
      employeeId: employee.id,
      scope: LeaveNoticeScope.EMPLOYEE,
      kind: LeaveNoticeKind.UPDATED,
      startOn: vacation.start_on,
      endOn: vacation.end_on,
    });
  }

  private async minuteCounter(
    tenantId: string,
    employeeId: string,
  ): Promise<CountMinutes> {
    const calendar = await this.workdayService.loadTenantCalendar(tenantId);
    return (startOn, endOn) =>
      this.workdayService.countChargeableMinutes(
        tenantId,
        employeeId,
        startOn,
        endOn,
        calendar.timezone,
        calendar.openingHours,
        calendar.holidays,
      );
  }

  private async sickParts(
    ranges: ValidatedDateRange[],
    count: CountMinutes,
  ): Promise<Array<{ range: ValidatedDateRange; minutes: number }>> {
    const parts = [];
    for (const range of ranges) {
      const minutes = await count(range.startOnStr, range.endOnStr);
      if (minutes > 0) parts.push({ range, minutes });
    }
    if (parts.length === 0) {
      throw new BadRequestException({
        code: LEAVE_ERROR_CODES.NO_WORKDAYS,
        message: 'Leave range contains zero chargeable minutes',
      });
    }
    return parts;
  }
}
