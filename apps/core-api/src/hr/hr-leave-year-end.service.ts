import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { currentScheduleByEmployee } from '../employee/employee-leave.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { formatLocalDate } from '../workshop/workshop-planner.time.js';
import type {
  ApplyLeaveCarryoverDto,
  CreateLeaveForfeitureDto,
  LeaveYearEndEmployeeDto,
  LeaveYearEndResponseDto,
} from './dto/hr-leave-year-end.dto.js';
import { HrIdentityService } from './hr-identity.service.js';
import { loadLeaveCountry, type LeaveCountry } from './hr-leave.entitlement.js';
import { lockEmployeeForLeave, toUtcDateOnly } from './hr-leave.helpers.js';
import { loadLeaveAccounts, type LeaveYearAccount } from './hr-leave-ledger.js';
import {
  isExpiringSoon,
  leaveExpiryDate,
  spreadNewestFirst,
} from './hr-leave-lots.js';
import {
  averageExpectedMinutesPerWorkday,
  FALLBACK_AVG_WORKDAY_MINUTES,
} from './hr-work-schedule.time.js';
import { HrWorkdayService } from './hr-workday.service.js';

interface Clock {
  tenantId: string;
  today: string;
  currentYear: number;
  country: LeaveCountry;
}

/** AUT-3093: year-end carry-over, expiry hints, reminders and strikes. Nothing lapses by itself. */
@Injectable()
export class HrLeaveYearEndService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly identityService: HrIdentityService,
    private readonly workdayService: HrWorkdayService,
  ) {}

  async getOverview(queryYear?: number): Promise<LeaveYearEndResponseDto> {
    this.identityService.assertOwnerAdmin();
    const clock = await this.clock();
    // Around the turn of the year the open year is still the running one.
    const fromYear = queryYear
      ? this.assertCarryYear(queryYear, clock)
      : Number(clock.today.slice(5, 7)) >= 10
        ? clock.currentYear
        : clock.currentYear - 1;
    return this.overview(clock, fromYear);
  }

  async applyCarryover(
    dto: ApplyLeaveCarryoverDto,
  ): Promise<LeaveYearEndResponseDto> {
    this.identityService.assertOwnerAdmin();
    const clock = await this.clock();
    const fromYear = this.assertCarryYear(dto.fromYear, clock);
    const { tenantId, country } = clock;
    const ids = [...new Set(dto.items.map((item) => item.employeeId))];
    const employees = await this.prisma.employee.findMany({
      where: { tenant_id: tenantId, id: { in: ids } },
    });
    const byId = new Map(employees.map((employee) => [employee.id, employee]));
    const missing = ids.find((id) => !byId.has(id));
    if (missing) throw new NotFoundException(`Employee ${missing} not found`);

    const userId = await this.resolveUserId();
    const year = fromYear + 1;
    // One transaction per person: setting the same value again is a no-op, so a retry never adds twice.
    for (const item of dto.items) {
      const employee = byId.get(item.employeeId)!;
      await this.prisma.$transaction(async (tx) => {
        await lockEmployeeForLeave(tx, tenantId, employee.id);
        const source = (
          await loadLeaveAccounts(tx, tenantId, [employee], fromYear, country)
        ).get(employee.id)!;
        const where = { tenant_id: tenantId, employee_id: employee.id, year };
        const existing = await tx.employeeLeaveCarryover.findFirst({ where });
        // Nothing open and never carried: a hand-entered carryover stays as it is.
        if (
          item.minutes === undefined &&
          source.restMinutes <= 0 &&
          !existing
        ) {
          return;
        }
        const minutes = item.minutes ?? Math.max(source.restMinutes, 0);
        const struck = await tx.employeeLeaveForfeiture.aggregate({
          where: { ...where, reverted_at: null },
          _sum: { minutes: true },
        });
        const carryover = Math.max(minutes - (struck._sum.minutes ?? 0), 0);
        const key = {
          tenant_id_employee_id_year: {
            tenant_id: tenantId,
            employee_id: employee.id,
            year,
          },
        };
        await tx.employeeLeaveBalance.upsert({
          where: key,
          create: {
            ...where,
            allowance_minutes: employee.annual_leave_minutes,
            carryover_minutes: carryover,
          },
          update: { carryover_minutes: carryover },
        });
        const record = {
          minutes,
          source_minutes: source.restMinutes,
          lots: spreadNewestFirst(source.openLots, minutes, fromYear).map(
            (lot) => ({ originYear: lot.originYear, minutes: lot.minutes }),
          ),
          confirmed_by_user_id: userId,
        };
        await tx.employeeLeaveCarryover.upsert({
          where: key,
          create: { ...where, ...record },
          update: record,
        });
      });
    }
    return this.overview(clock, fromYear);
  }

  async sendReminder(employeeId: string): Promise<void> {
    this.identityService.assertOwnerAdmin();
    const clock = await this.clock();
    const { account } = await this.currentAccount(clock, employeeId);
    const minutes = account.openLots.reduce((sum, lot) => sum + lot.minutes, 0);
    if (minutes <= 0) {
      throw new ConflictException({
        code: 'LEAVE_REMINDER_NOTHING_OPEN',
        message: 'There is no open leave to remind about',
      });
    }
    await this.prisma.employeeLeaveReminder.create({
      data: {
        tenant_id: clock.tenantId,
        employee_id: employeeId,
        year: clock.currentYear,
        minutes,
        expires_on: toUtcDateOnly(
          leaveExpiryDate(account.openLots[0].originYear, clock.country),
        ),
        sent_by_user_id: await this.resolveUserId(),
      },
    });
  }

  async forfeit(
    employeeId: string,
    dto: CreateLeaveForfeitureDto,
  ): Promise<void> {
    this.identityService.assertOwnerAdmin();
    const clock = await this.clock();
    const { tenantId, currentYear, country } = clock;
    const employee = await this.requireEmployee(tenantId, employeeId);
    const userId = await this.resolveUserId();
    await this.prisma.$transaction(async (tx) => {
      await lockEmployeeForLeave(tx, tenantId, employeeId);
      const account = (
        await loadLeaveAccounts(tx, tenantId, [employee], currentYear, country)
      ).get(employeeId)!;
      const lot = account.openLots.find(
        (entry) =>
          entry.originYear === dto.originYear && entry.originYear < currentYear,
      );
      if (!lot || dto.minutes > lot.minutes) {
        throw new ConflictException({
          code: 'LEAVE_FORFEIT_EXCEEDS_REST',
          message: 'Cannot strike more than the open carried leave',
        });
      }
      await tx.employeeLeaveBalance.updateMany({
        where: {
          tenant_id: tenantId,
          employee_id: employeeId,
          year: currentYear,
        },
        data: { carryover_minutes: { decrement: dto.minutes } },
      });
      await tx.employeeLeaveForfeiture.create({
        data: {
          tenant_id: tenantId,
          employee_id: employeeId,
          year: currentYear,
          origin_year: dto.originYear,
          minutes: dto.minutes,
          reason: dto.reason,
          created_by_user_id: userId,
        },
      });
    });
  }

  async revertForfeiture(id: string): Promise<void> {
    this.identityService.assertOwnerAdmin();
    const tenantId = await this.tenantContext.getTenantId();
    const row = await this.prisma.employeeLeaveForfeiture.findFirst({
      where: { id, tenant_id: tenantId },
    });
    if (!row) throw new NotFoundException(`Strike ${id} not found`);
    const userId = await this.resolveUserId();
    await this.prisma.$transaction(async (tx) => {
      await lockEmployeeForLeave(tx, tenantId, row.employee_id);
      const reverted = await tx.employeeLeaveForfeiture.updateMany({
        where: { id, tenant_id: tenantId, reverted_at: null },
        data: { reverted_at: new Date(), reverted_by_user_id: userId },
      });
      if (reverted.count === 0) {
        throw new ConflictException({
          code: 'LEAVE_FORFEIT_ALREADY_REVERTED',
          message: 'This strike was already undone',
        });
      }
      await tx.employeeLeaveBalance.updateMany({
        where: {
          tenant_id: tenantId,
          employee_id: row.employee_id,
          year: row.year,
        },
        data: { carryover_minutes: { increment: row.minutes } },
      });
    });
  }

  private async overview(
    clock: Clock,
    fromYear: number,
  ): Promise<LeaveYearEndResponseDto> {
    const { tenantId, currentYear, country } = clock;
    const employees = await this.prisma.employee.findMany({
      where: { tenant_id: tenantId, is_active: true },
      orderBy: [{ sort_order: 'asc' }, { name: 'asc' }],
    });
    const scope = {
      tenant_id: tenantId,
      employee_id: { in: employees.map((employee) => employee.id) },
    };
    const accounts = (year: number) =>
      loadLeaveAccounts(this.prisma, tenantId, employees, year, country);
    const [source, target, current, records, struck, reminders, schedules] =
      await Promise.all([
        accounts(fromYear),
        accounts(fromYear + 1),
        accounts(currentYear),
        this.prisma.employeeLeaveCarryover.findMany({
          where: { ...scope, year: fromYear + 1 },
        }),
        this.prisma.employeeLeaveForfeiture.findMany({
          where: { ...scope, year: currentYear, reverted_at: null },
          orderBy: { createdAt: 'asc' },
        }),
        this.prisma.employeeLeaveReminder.findMany({
          where: { ...scope, year: currentYear },
          orderBy: { sent_at: 'asc' },
        }),
        this.prisma.employeeWorkSchedule.findMany({
          where: scope,
          orderBy: { effective_from: 'asc' },
          include: { days: { where: { tenant_id: tenantId } } },
        }),
      ]);
    const scheduleBy = currentScheduleByEmployee(
      schedules,
      toUtcDateOnly(clock.today),
    );
    const recordBy = new Map(records.map((row) => [row.employee_id, row]));
    const reminderBy = new Map(
      reminders.map((row) => [row.employee_id, row.sent_at]),
    );

    const rows: LeaveYearEndEmployeeDto[] = employees.map((employee) => {
      const rest = source.get(employee.id)!.restMinutes;
      const record = recordBy.get(employee.id);
      const days = scheduleBy.get(employee.id)?.days;
      return {
        employeeId: employee.id,
        name: employee.name,
        averageWorkdayMinutes: days
          ? averageExpectedMinutesPerWorkday(days)
          : FALLBACK_AVG_WORKDAY_MINUTES,
        hasLogin: employee.user_id !== null,
        restMinutes: rest,
        carryoverMinutes: target.get(employee.id)!.carryoverMinutes,
        status: carryStatus(rest, record?.source_minutes),
        lots: toLotDtos(current.get(employee.id)!, clock),
        forfeitures: struck
          .filter((row) => row.employee_id === employee.id)
          .map((row) => ({
            id: row.id,
            originYear: row.origin_year,
            minutes: row.minutes,
            reason: row.reason,
            createdAt: row.createdAt,
          })),
        lastReminderAt: reminderBy.get(employee.id) ?? null,
      };
    });

    return {
      fromYear,
      toYear: fromYear + 1,
      currentYear,
      country,
      employees: rows,
    };
  }

  private async currentAccount(clock: Clock, employeeId: string) {
    const employee = await this.requireEmployee(clock.tenantId, employeeId);
    const accounts = await loadLeaveAccounts(
      this.prisma,
      clock.tenantId,
      [employee],
      clock.currentYear,
      clock.country,
    );
    return { account: accounts.get(employeeId)! };
  }

  private async requireEmployee(tenantId: string, employeeId: string) {
    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, tenant_id: tenantId },
    });
    if (!employee) {
      throw new NotFoundException(`Employee ${employeeId} not found`);
    }
    return employee;
  }

  private assertCarryYear(fromYear: number, clock: Clock): number {
    if (fromYear !== clock.currentYear && fromYear !== clock.currentYear - 1) {
      throw new BadRequestException({
        code: 'LEAVE_CARRYOVER_YEAR_INVALID',
        message: 'Carry-over is only possible for this or last year',
      });
    }
    return fromYear;
  }

  private async clock(): Promise<Clock> {
    const tenantId = await this.tenantContext.getTenantId();
    const { timezone } = await this.workdayService.loadTenantCalendar(tenantId);
    const today = formatLocalDate(new Date(), timezone);
    return {
      tenantId,
      today,
      currentYear: Number(today.slice(0, 4)),
      country: await loadLeaveCountry(this.prisma, tenantId),
    };
  }

  private async resolveUserId(): Promise<string | null> {
    const firebaseUid = this.tenantContext.getAuthenticatedUser()?.userId;
    if (!firebaseUid) return null;
    const user = await this.prisma.user.findFirst({
      where: { firebaseUid },
      select: { id: true },
    });
    return user?.id ?? null;
  }
}

function carryStatus(
  restMinutes: number,
  confirmedSource: number | undefined,
): LeaveYearEndEmployeeDto['status'] {
  if (confirmedSource === undefined) return restMinutes > 0 ? 'OPEN' : 'NONE';
  return confirmedSource === restMinutes ? 'DONE' : 'OUTDATED';
}

function toLotDtos(account: LeaveYearAccount, clock: Clock) {
  return account.openLots.map((lot) => {
    const expiresOn = leaveExpiryDate(lot.originYear, clock.country);
    return {
      originYear: lot.originYear,
      minutes: lot.minutes,
      expiresOn,
      expiring: isExpiringSoon(expiresOn, clock.today),
      strikable: lot.originYear < clock.currentYear,
    };
  });
}
