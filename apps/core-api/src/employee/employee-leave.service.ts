import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { formatLocalDate } from '../workshop/workshop-planner.time.js';
import { HrWorkScheduleService } from '../hr/hr-work-schedule.service.js';
import {
  averageExpectedMinutesPerWorkday,
  expectedMinutesForScheduleDay,
  FALLBACK_AVG_WORKDAY_MINUTES,
} from '../hr/hr-work-schedule.time.js';
import {
  ACTIVE_LEAVE_STATUSES,
  currentYearAllowanceChange,
  entitledAllowanceMinutes,
} from '../hr/hr-leave.helpers.js';
import {
  leaveEntitlementMonths,
  loadLeaveCountry,
  suggestedLeaveRaiseMinutes,
} from '../hr/hr-leave.entitlement.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { findSettingsSite } from '../site/settings-site.js';
import {
  accountDisplayName,
  EmployeeAccount,
  mapEmployee,
  RawEmployee,
  toDateOnly,
} from './employee.helpers.js';

const DEFAULT_TIME_ZONE = 'Europe/Vienna';

@Injectable()
export class EmployeeLeaveService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scheduleService: HrWorkScheduleService,
  ) {}

  async getCurrentLocalYear(tenantId: string): Promise<number> {
    const localDate = await this.getCurrentLocalDateString(tenantId);
    return Number(localDate.slice(0, 4));
  }

  async getCurrentLocalDate(tenantId: string): Promise<Date> {
    return toDateOnly(await this.getCurrentLocalDateString(tenantId));
  }

  async getCurrentLocalDateString(tenantId: string): Promise<string> {
    const settings = await findSettingsSite(this.prisma, tenantId);
    return formatLocalDate(new Date(), settings?.timezone ?? DEFAULT_TIME_ZONE);
  }

  /** E-mail/name of the linked logins, read only through this tenant's memberships. */
  private async loadAccounts(
    tenantId: string,
    employees: RawEmployee[],
  ): Promise<Map<string, EmployeeAccount>> {
    const userIds = employees
      .map((employee) => employee.user_id)
      .filter((id): id is string => Boolean(id));
    if (userIds.length === 0) {
      return new Map();
    }
    const members = await this.prisma.tenantMember.findMany({
      where: { tenant_id: tenantId, user_id: { in: userIds } },
      select: {
        user_id: true,
        is_active: true,
        user: { select: { email: true, firstName: true, lastName: true } },
      },
    });
    return new Map(
      members.map((member) => [
        member.user_id,
        {
          email: member.user.email,
          displayName: accountDisplayName(member.user),
          isActive: member.is_active,
        },
      ]),
    );
  }

  async attachRemaining(tenantId: string, employees: RawEmployee[]) {
    if (employees.length === 0) {
      return [];
    }

    const localDate = await this.getCurrentLocalDateString(tenantId);
    const year = Number(localDate.slice(0, 4));
    const employeeIds = employees.map((employee) => employee.id);
    const accountByUser = await this.loadAccounts(tenantId, employees);
    const [balances, bookedMinutes, schedules, country] = await Promise.all([
      this.prisma.employeeLeaveBalance.findMany({
        where: {
          tenant_id: tenantId,
          employee_id: { in: employeeIds },
          year,
        },
        select: {
          employee_id: true,
          year: true,
          allowance_minutes: true,
          carryover_minutes: true,
        },
      }),
      this.prisma.leaveRequest.groupBy({
        by: ['employee_id'],
        where: {
          tenant_id: tenantId,
          employee_id: { in: employeeIds },
          status: { in: ACTIVE_LEAVE_STATUSES },
          leave_type: 'VACATION',
          start_on: {
            gte: new Date(Date.UTC(year, 0, 1)),
            lt: new Date(Date.UTC(year + 1, 0, 1)),
          },
        },
        _sum: { minutes_charged: true },
      }),
      this.prisma.employeeWorkSchedule.findMany({
        where: {
          tenant_id: tenantId,
          employee_id: { in: employeeIds },
        },
        orderBy: { effective_from: 'asc' },
        select: {
          employee_id: true,
          effective_from: true,
          site_id: true,
          site: { select: { name: true } },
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
      loadLeaveCountry(this.prisma, tenantId),
    ]);

    const currentSchedules = currentScheduleByEmployee(
      schedules,
      toDateOnly(localDate),
    );

    const balanceByEmployee = new Map(
      balances.map((balance) => [balance.employee_id, balance]),
    );
    const bookedMinutesByEmployee = new Map(
      bookedMinutes.map((booking) => [
        booking.employee_id,
        booking._sum.minutes_charged ?? 0,
      ]),
    );

    return employees.map((employee) => {
      const balance = balanceByEmployee.get(employee.id);
      const allowanceMinutes = entitledAllowanceMinutes(
        balance?.allowance_minutes ?? employee.annual_leave_minutes,
        employee.hired_on,
        year,
        country,
      );
      const carryoverMinutes = balance?.carryover_minutes ?? 0;
      const booked = bookedMinutesByEmployee.get(employee.id) ?? 0;

      const schedule = currentSchedules.get(employee.id);
      const days = schedule?.days;

      return mapEmployee(
        employee,
        {
          remainingLeaveMinutes: allowanceMinutes + carryoverMinutes - booked,
          entitledLeaveMinutes: allowanceMinutes,
          carryoverMinutes,
          leaveBalanceYear: balance?.year ?? year,
          averageWorkdayMinutes: days
            ? averageExpectedMinutesPerWorkday(days)
            : FALLBACK_AVG_WORKDAY_MINUTES,
          leaveCountry: country,
          ...homeSiteOf(schedule),
          leaveEntitlementMonths: leaveEntitlementMonths(
            employee.hired_on,
            year,
            country,
          ),
          leaveRaiseMinutes: suggestedLeaveRaiseMinutes({
            country,
            serviceFrom: employee.leave_service_from ?? employee.hired_on,
            year,
            weeklyMinutes: (days ?? []).reduce(
              (sum, day) => sum + expectedMinutesForScheduleDay(day),
              0,
            ),
            annualMinutes: employee.annual_leave_minutes,
          }),
        },
        employee.user_id ? accountByUser.get(employee.user_id) : undefined,
      );
    });
  }

  async seedInitialScheduleAndAllowance(
    transaction: Prisma.TransactionClient,
    tenantId: string,
    employeeId: string,
    effectiveFrom: Date,
    requestedAnnualLeaveMinutes?: number,
    requestedAnnualLeaveDays?: number,
    siteId?: string,
  ): Promise<number> {
    const schedule = await this.scheduleService.seedInitialSchedule(
      transaction,
      tenantId,
      employeeId,
      effectiveFrom,
      siteId,
    );
    const avgMinutes = averageExpectedMinutesPerWorkday(schedule.days);
    if (requestedAnnualLeaveMinutes !== undefined) {
      return requestedAnnualLeaveMinutes;
    }
    if (requestedAnnualLeaveDays !== undefined) {
      return Math.round(requestedAnnualLeaveDays * avgMinutes);
    }
    return this.scheduleService.defaultAnnualLeaveMinutes(avgMinutes);
  }

  /** `previousAnnualMinutes`: the annual allowance before this edit, read under the employee's leave lock. */
  async updateCurrentYearLeaveBalance(
    transaction: Prisma.TransactionClient,
    tenantId: string,
    employeeId: string,
    previousAnnualMinutes: number,
    annualLeaveMinutes: number,
  ): Promise<void> {
    const currentYear = await this.getCurrentLocalYear(tenantId);
    await transaction.employeeLeaveBalance.upsert({
      where: {
        tenant_id_employee_id_year: {
          tenant_id: tenantId,
          employee_id: employeeId,
          year: currentYear,
        },
      },
      create: {
        tenant_id: tenantId,
        employee_id: employeeId,
        year: currentYear,
        allowance_minutes: annualLeaveMinutes,
        carryover_minutes: 0,
      },
      update: {
        allowance_minutes: currentYearAllowanceChange(
          previousAnnualMinutes,
          annualLeaveMinutes,
        ),
      },
    });
  }
}

function homeSiteOf(
  schedule:
    { site_id: string | null; site: { name: string } | null } | undefined,
) {
  return {
    homeSiteId: schedule?.site_id,
    homeSiteName: schedule?.site?.name,
  };
}

/**
 * Versions come ascending by effective_from: the last one already in effect is current; without one (hire date in
 * the future) the earliest future version applies.
 */
export function currentScheduleByEmployee<
  T extends { employee_id: string; effective_from: Date },
>(schedules: T[], today: Date): Map<string, T> {
  const chosen = new Map<string, T>();
  for (const schedule of schedules) {
    const existing = chosen.get(schedule.employee_id);
    const inEffect = schedule.effective_from.getTime() <= today.getTime();
    if (!existing || inEffect) chosen.set(schedule.employee_id, schedule);
  }
  return chosen;
}
