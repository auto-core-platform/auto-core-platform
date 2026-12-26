import { BadRequestException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { formatLocalDate } from '../workshop/workshop-planner.time.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  ACTIVE_LEAVE_STATUSES,
  entitledAllowanceMinutes,
  lockEmployeeForLeave,
} from './hr-leave.helpers.js';
import { rescaleLeaveYearEndRecords } from './hr-leave-ledger.js';
import {
  leaveEntitlementMonths,
  loadLeaveCountry,
  type LeaveCountry,
} from './hr-leave.entitlement.js';
import {
  averageExpectedMinutesPerWorkday,
  expectedMinutesForScheduleDay,
} from './hr-work-schedule.time.js';
import type { ScheduleDayInput } from './hr-work-schedule.types.js';
import { findSettingsSite } from '../site/settings-site.js';

const DEFAULT_TIME_ZONE = 'Europe/Vienna';

type DbClient = Prisma.TransactionClient | PrismaService;

export interface LeaveConversion {
  /** False when the version is not in effect yet or there is nothing to compare. */
  applies: boolean;
  /** True for a future-dated version that changes the weekly minutes: it cannot be saved yet. */
  blocked: boolean;
  /** True when saving is refused because a neighbouring version has other weekly minutes. */
  neighbourConflict: boolean;
  remainingBeforeMinutes: number;
  remainingAfterMinutes: number;
  averageBeforeMinutes: number;
  averageAfterMinutes: number;
  newAllowanceMinutes: number;
  newCarryoverMinutes: number;
  year: number;
}

/** Minutes worked in a week: the entitlement is kept in weeks, so this is the conversion base. */
export function weeklyScheduleMinutes(days: ScheduleDayInput[]): number {
  return days.reduce((sum, day) => sum + expectedMinutesForScheduleDay(day), 0);
}

type ComputedConversion = Omit<LeaveConversion, 'neighbourConflict'>;

/** The year's leave figures the conversion starts from. */
interface LeaveAccount {
  year: number;
  annualMinutes: number;
  allowanceMinutes: number;
  carryoverMinutes: number;
  hiredOn: Date | null;
  country: LeaveCountry;
  bookings: { id: string; minutes_charged: number; end_on: Date }[];
}

interface PlannedConversion {
  conversion: ComputedConversion;
  bookingsAfter: { id: string; minutes_charged: number }[];
  factor: number;
  employeeAnnualMinutes: number;
}

interface NeighbourCheck {
  tenantId: string;
  employeeId: string;
  effectiveFrom: Date;
  days: ScheduleDayInput[];
  excludeScheduleId?: string;
  checkPredecessor: boolean;
}

const SCHEDULE_DAYS_SELECT = {
  days: {
    select: {
      weekday: true,
      is_working: true,
      start_time: true,
      end_time: true,
      break_minutes: true,
    },
  },
} as const;

/**
 * The nearest version with working time. A week without any (ruling 20) says nothing about the entitlement in
 * weeks, so it is skipped: converting to or from 0 minutes would wipe the open leave.
 */
function firstWorkingVersion<T extends { days: ScheduleDayInput[] }>(
  versions: T[],
): T | undefined {
  return versions.find((version) => weeklyScheduleMinutes(version.days) > 0);
}

/** Stored allowance that yields `entitled` after the hire-year proration of `entitledAllowanceMinutes`. */
function storedAllowanceFor(
  entitled: number,
  months: number,
  unprorated: number,
): number {
  if (months === 12) {
    return entitled;
  }
  // Nothing is entitled this year (DE hire in December): the annual value only follows the week.
  return months === 0 ? unprorated : Math.round((entitled * 12) / months);
}

/**
 * Rescale the open leave to the new weekly minutes, so the remaining days stay equal for the same number of
 * workdays and shrink proportionally for fewer workdays. Booked minutes keep their value.
 */
export function convertLeaveMinutes(input: {
  allowanceMinutes: number;
  carryoverMinutes: number;
  /** Charged minutes of bookings that end before the switch: they keep their value. */
  bookedBeforeMinutes: number;
  /** Charged minutes of bookings that run into or after the new version: they are rescaled too. */
  bookedAfterMinutes: number;
  hiredOn: Date | null;
  year: number;
  country: LeaveCountry;
  weeklyBefore: number;
  weeklyAfter: number;
}): Pick<
  LeaveConversion,
  | 'remainingBeforeMinutes'
  | 'remainingAfterMinutes'
  | 'newAllowanceMinutes'
  | 'newCarryoverMinutes'
> & { factor: number } {
  const entitled = entitledAllowanceMinutes(
    input.allowanceMinutes,
    input.hiredOn,
    input.year,
    input.country,
  );
  const remainingBefore =
    entitled +
    input.carryoverMinutes -
    input.bookedBeforeMinutes -
    input.bookedAfterMinutes;
  // Nothing to convert to or from a week without working time.
  const factor =
    input.weeklyBefore > 0 && input.weeklyAfter > 0
      ? input.weeklyAfter / input.weeklyBefore
      : 1;
  const remainingAfter = Math.round(remainingBefore * factor);
  const newCarryover = Math.round(input.carryoverMinutes * factor);
  const newEntitled =
    remainingAfter -
    newCarryover +
    input.bookedBeforeMinutes +
    Math.round(input.bookedAfterMinutes * factor);
  return {
    factor,
    remainingBeforeMinutes: remainingBefore,
    remainingAfterMinutes: remainingAfter,
    newAllowanceMinutes: storedAllowanceFor(
      newEntitled,
      leaveEntitlementMonths(input.hiredOn, input.year, input.country),
      Math.round(input.allowanceMinutes * factor),
    ),
    newCarryoverMinutes: newCarryover,
  };
}

@Injectable()
export class HrWorkScheduleLeaveConversion {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * What saving would do, including its refusals. `plannedScheduleId` names a version that has not started and is
   * being corrected: that never converts, it only has to fit its neighbours.
   */
  async preview(
    tenantId: string,
    employeeId: string,
    effectiveFrom: Date,
    days: ScheduleDayInput[],
    plannedScheduleId?: string,
  ): Promise<LeaveConversion> {
    const [{ conversion }, neighbourConflict] = await Promise.all([
      this.compute(
        this.prisma,
        tenantId,
        employeeId,
        effectiveFrom,
        days,
        plannedScheduleId,
      ),
      this.hasNeighbourConflict(this.prisma, {
        tenantId,
        employeeId,
        effectiveFrom,
        days,
        excludeScheduleId: plannedScheduleId,
        checkPredecessor: plannedScheduleId !== undefined,
      }),
    ]);
    if (plannedScheduleId === undefined) {
      return { ...conversion, neighbourConflict };
    }
    return {
      ...conversion,
      applies: false,
      blocked: false,
      neighbourConflict,
      remainingAfterMinutes: conversion.remainingBeforeMinutes,
    };
  }

  /**
   * A version that is planned for later cannot be converted on its date, so its weekly minutes must equal its
   * neighbours': the version before it (when `checkPredecessor`) and the one after it. Weeks without working
   * time are neither checked nor counted as neighbours.
   */
  async assertWeekStable(db: DbClient, params: NeighbourCheck): Promise<void> {
    if (await this.hasNeighbourConflict(db, params)) {
      throw new BadRequestException(
        'This work schedule version cannot change the weekly minutes before a neighbouring version; the leave cannot be converted on its date.',
      );
    }
  }

  private async hasNeighbourConflict(
    db: DbClient,
    params: NeighbourCheck,
  ): Promise<boolean> {
    const weekly = weeklyScheduleMinutes(params.days);
    if (weekly === 0) {
      return false;
    }
    const scope = {
      tenant_id: params.tenantId,
      employee_id: params.employeeId,
      ...(params.excludeScheduleId
        ? { id: { not: params.excludeScheduleId } }
        : {}),
    };
    const [earlier, later] = await Promise.all([
      params.checkPredecessor
        ? db.employeeWorkSchedule.findMany({
            where: { ...scope, effective_from: { lt: params.effectiveFrom } },
            orderBy: { effective_from: 'desc' },
            select: SCHEDULE_DAYS_SELECT,
          })
        : Promise.resolve([]),
      db.employeeWorkSchedule.findMany({
        where: { ...scope, effective_from: { gt: params.effectiveFrom } },
        orderBy: { effective_from: 'asc' },
        select: SCHEDULE_DAYS_SELECT,
      }),
    ]);
    return [earlier, later].some((versions) => {
      const neighbour = firstWorkingVersion(versions);
      return (
        neighbour !== undefined &&
        weeklyScheduleMinutes(neighbour.days) !== weekly
      );
    });
  }

  /** Applies the conversion inside the schedule transaction. */
  async applyOnCreate(
    transaction: Prisma.TransactionClient,
    tenantId: string,
    employeeId: string,
    effectiveFrom: Date,
    days: ScheduleDayInput[],
  ): Promise<void> {
    // Before any read below, so bookings and balance edits cannot slip in between read and write.
    await lockEmployeeForLeave(transaction, tenantId, employeeId);
    await this.assertWeekStable(transaction, {
      tenantId,
      employeeId,
      effectiveFrom,
      days,
      checkPredecessor: false,
    });
    const { conversion, bookingsAfter, factor, employeeAnnualMinutes } =
      await this.compute(
        transaction,
        tenantId,
        employeeId,
        effectiveFrom,
        days,
      );
    if (conversion.blocked) {
      throw new BadRequestException(
        'A future work schedule version cannot change the weekly minutes yet; create it on its effective date.',
      );
    }
    // An unchanged week is left alone: rewriting it would only add rounding drift (hire-year proration).
    if (!conversion.applies || factor === 1) {
      return;
    }
    // Bookings running into the new version were charged with the old workday: rescale them with the balance.
    for (const booking of bookingsAfter) {
      await transaction.leaveRequest.updateMany({
        where: { id: booking.id, tenant_id: tenantId },
        data: { minutes_charged: Math.round(booking.minutes_charged * factor) },
      });
    }
    await transaction.employeeLeaveBalance.upsert({
      where: {
        tenant_id_employee_id_year: {
          tenant_id: tenantId,
          employee_id: employeeId,
          year: conversion.year,
        },
      },
      create: {
        tenant_id: tenantId,
        employee_id: employeeId,
        year: conversion.year,
        allowance_minutes: conversion.newAllowanceMinutes,
        carryover_minutes: conversion.newCarryoverMinutes,
      },
      update: {
        allowance_minutes: conversion.newAllowanceMinutes,
        carryover_minutes: conversion.newCarryoverMinutes,
      },
    });
    // Last year keeps its minutes; a later carry-over from it converts with this factor.
    const previousYear = conversion.year - 1;
    await transaction.employeeLeaveBalance.upsert({
      where: {
        tenant_id_employee_id_year: {
          tenant_id: tenantId,
          employee_id: employeeId,
          year: previousYear,
        },
      },
      create: {
        tenant_id: tenantId,
        employee_id: employeeId,
        year: previousYear,
        allowance_minutes: employeeAnnualMinutes,
        next_year_factor: factor,
      },
      update: { next_year_factor: { multiply: factor } },
    });
    await rescaleLeaveYearEndRecords(
      transaction,
      tenantId,
      employeeId,
      conversion.year,
      factor,
    );
    await this.convertLaterYears(
      transaction,
      tenantId,
      employeeId,
      conversion,
      factor,
      employeeAnnualMinutes,
    );
  }

  /**
   * The yearly entitlement is kept in weeks too: the employee default and every later year (balance rows and
   * their bookings) follow the same factor, so 1 January does not bring the old minutes back.
   */
  private async convertLaterYears(
    transaction: Prisma.TransactionClient,
    tenantId: string,
    employeeId: string,
    conversion: ComputedConversion,
    factor: number,
    employeeAnnualMinutes: number,
  ): Promise<void> {
    // The employee default is scaled on its own: the current year's stored allowance still carries the booked
    // minutes that keep their old value, which must not leak into later years.
    await transaction.employee.updateMany({
      where: { id: employeeId, tenant_id: tenantId },
      data: {
        annual_leave_minutes: Math.round(employeeAnnualMinutes * factor),
      },
    });
    const [balances, bookings] = await Promise.all([
      transaction.employeeLeaveBalance.findMany({
        where: {
          tenant_id: tenantId,
          employee_id: employeeId,
          year: { gt: conversion.year },
        },
        select: { id: true, allowance_minutes: true, carryover_minutes: true },
      }),
      transaction.leaveRequest.findMany({
        where: {
          tenant_id: tenantId,
          employee_id: employeeId,
          status: { in: ACTIVE_LEAVE_STATUSES },
          leave_type: 'VACATION',
          start_on: { gte: new Date(Date.UTC(conversion.year + 1, 0, 1)) },
        },
        select: { id: true, minutes_charged: true },
      }),
    ]);
    for (const balance of balances) {
      await transaction.employeeLeaveBalance.updateMany({
        where: { id: balance.id, tenant_id: tenantId },
        data: {
          allowance_minutes: Math.round(balance.allowance_minutes * factor),
          carryover_minutes: Math.round(balance.carryover_minutes * factor),
        },
      });
    }
    for (const booking of bookings) {
      await transaction.leaveRequest.updateMany({
        where: { id: booking.id, tenant_id: tenantId },
        data: { minutes_charged: Math.round(booking.minutes_charged * factor) },
      });
    }
  }

  private async compute(
    db: DbClient,
    tenantId: string,
    employeeId: string,
    effectiveFrom: Date,
    days: ScheduleDayInput[],
    excludeScheduleId?: string,
  ): Promise<PlannedConversion> {
    const today = await this.localToday(db, tenantId, employeeId);
    const [previous, account] = await Promise.all([
      this.loadPreviousVersion(
        db,
        tenantId,
        employeeId,
        effectiveFrom,
        excludeScheduleId,
      ),
      this.loadLeaveAccount(
        db,
        tenantId,
        employeeId,
        Number(today.slice(0, 4)),
      ),
    ]);
    return planConversion({ today, previous, account, effectiveFrom, days });
  }

  private async localToday(
    db: DbClient,
    tenantId: string,
    employeeId: string,
  ): Promise<string> {
    const site = await findSettingsSite(db, tenantId, { employeeId });
    return formatLocalDate(new Date(), site?.timezone ?? DEFAULT_TIME_ZONE);
  }

  /** After a week without working time, compare with the last week that had some. */
  private async loadPreviousVersion(
    db: DbClient,
    tenantId: string,
    employeeId: string,
    effectiveFrom: Date,
    excludeScheduleId?: string,
  ): Promise<{ days: ScheduleDayInput[] } | undefined> {
    const earlier = await db.employeeWorkSchedule.findMany({
      where: {
        tenant_id: tenantId,
        employee_id: employeeId,
        effective_from: { lt: effectiveFrom },
        ...(excludeScheduleId ? { id: { not: excludeScheduleId } } : {}),
      },
      orderBy: { effective_from: 'desc' },
      select: SCHEDULE_DAYS_SELECT,
    });
    return firstWorkingVersion(earlier);
  }

  private async loadLeaveAccount(
    db: DbClient,
    tenantId: string,
    employeeId: string,
    year: number,
  ): Promise<LeaveAccount> {
    const [employee, balance, bookings, country] = await Promise.all([
      db.employee.findFirst({
        where: { id: employeeId, tenant_id: tenantId },
        select: { annual_leave_minutes: true, hired_on: true },
      }),
      db.employeeLeaveBalance.findFirst({
        where: { tenant_id: tenantId, employee_id: employeeId, year },
        select: { allowance_minutes: true, carryover_minutes: true },
      }),
      db.leaveRequest.findMany({
        where: {
          tenant_id: tenantId,
          employee_id: employeeId,
          status: { in: ACTIVE_LEAVE_STATUSES },
          leave_type: 'VACATION',
          start_on: {
            gte: new Date(Date.UTC(year, 0, 1)),
            lt: new Date(Date.UTC(year + 1, 0, 1)),
          },
        },
        select: { id: true, minutes_charged: true, end_on: true },
      }),
      loadLeaveCountry(db, tenantId),
    ]);
    const annualMinutes = employee?.annual_leave_minutes ?? 0;
    return {
      year,
      annualMinutes,
      allowanceMinutes: balance?.allowance_minutes ?? annualMinutes,
      carryoverMinutes: balance?.carryover_minutes ?? 0,
      hiredOn: employee?.hired_on ?? null,
      country,
      bookings,
    };
  }
}

/** The calculation itself, on loaded inputs. */
function planConversion(input: {
  today: string;
  previous: { days: ScheduleDayInput[] } | undefined;
  account: LeaveAccount;
  effectiveFrom: Date;
  days: ScheduleDayInput[];
}): PlannedConversion {
  const { previous, account, effectiveFrom, days } = input;
  const inEffect = effectiveFrom.toISOString().slice(0, 10) <= input.today;
  const weeklyBefore = previous ? weeklyScheduleMinutes(previous.days) : 0;
  const weeklyAfter = weeklyScheduleMinutes(days);
  const averageAfter = averageExpectedMinutesPerWorkday(days);
  const averageBefore = previous
    ? averageExpectedMinutesPerWorkday(previous.days)
    : averageAfter;

  const bookingsAfter = account.bookings.filter(
    (booking) => booking.end_on.getTime() >= effectiveFrom.getTime(),
  );
  const bookedAfter = sumCharged(bookingsAfter);

  const converted = convertLeaveMinutes({
    allowanceMinutes: account.allowanceMinutes,
    carryoverMinutes: account.carryoverMinutes,
    bookedBeforeMinutes: sumCharged(account.bookings) - bookedAfter,
    bookedAfterMinutes: bookedAfter,
    hiredOn: account.hiredOn,
    year: account.year,
    country: account.country,
    weeklyBefore,
    weeklyAfter,
  });
  const comparable = previous !== undefined && weeklyAfter > 0;
  const applies = comparable && inEffect;
  const blocked = comparable && !inEffect && weeklyBefore !== weeklyAfter;
  return {
    conversion: {
      applies,
      blocked,
      ...converted,
      remainingAfterMinutes: applies
        ? converted.remainingAfterMinutes
        : converted.remainingBeforeMinutes,
      averageBeforeMinutes: averageBefore,
      averageAfterMinutes: averageAfter,
      year: account.year,
    },
    bookingsAfter,
    factor: converted.factor,
    employeeAnnualMinutes: account.annualMinutes,
  };
}

function sumCharged(bookings: { minutes_charged: number }[]): number {
  return bookings.reduce((sum, booking) => sum + booking.minutes_charged, 0);
}
