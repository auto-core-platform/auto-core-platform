import {
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { isPlannable } from '../employee/employee-plannable.js';
import { workdayMinutesFromTimes } from '../hr/hr-work-schedule.time.js';
import { formatLocalDate } from './workshop-planner.time.js';
import { WORKSHOP_BOARD_ERROR_CODES } from './workshop-board-handover.helpers.js';

/**
 * Site scope of a mechanic (AUT-1858). Employee has no site field; the work schedule is the
 * only site link. Schedules are versioned by `effective_from`, so only the version in force
 * today counts. A mechanic belongs to a site when that version names it or has no site (all
 * sites); a mechanic without a version in force is not restricted.
 */
export async function resolveSiteToday(
  db: Pick<Prisma.TransactionClient, 'site'>,
  tenantId: string,
  siteId: string,
): Promise<Date> {
  const site = await db.site.findFirst({
    where: { id: siteId, tenant_id: tenantId },
    select: { timezone: true },
  });
  const today = formatLocalDate(new Date(), site?.timezone ?? 'Europe/Vienna');
  return new Date(`${today}T00:00:00.000Z`);
}

export function currentScheduleSelect(today: Date) {
  return {
    where: { effective_from: { lte: today } },
    orderBy: { effective_from: 'desc' },
    take: 1,
    select: {
      site_id: true,
      days: {
        select: {
          weekday: true,
          is_working: true,
          start_time: true,
          end_time: true,
          break_minutes: true,
        },
      },
    },
  } satisfies Prisma.Employee$workSchedulesArgs;
}

export function worksAtSite(
  currentSchedule: { site_id: string | null }[],
  siteId: string,
): boolean {
  const current = currentSchedule[0];
  return !current || current.site_id === null || current.site_id === siteId;
}

export interface AssignableBoardResources {
  tx: Prisma.TransactionClient;
  tenantId: string;
  siteId: string;
  mechanicId?: string | null;
  bayId?: string | null;
}

async function assertAssignableMechanic(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  mechanicId: string,
): Promise<void> {
  const today = await resolveSiteToday(tx, tenantId, siteId);
  const mechanic = await tx.employee.findFirst({
    where: { id: mechanicId, tenant_id: tenantId },
    select: {
      id: true,
      role: true,
      plannable: true,
      is_active: true,
      workSchedules: currentScheduleSelect(today),
    },
  });

  if (!mechanic) {
    throw new NotFoundException({
      code: WORKSHOP_BOARD_ERROR_CODES.MECHANIC_NOT_FOUND,
      message: `Employee ${mechanicId} not found`,
    });
  }

  if (!isPlannable(mechanic)) {
    throw new UnprocessableEntityException({
      code: WORKSHOP_BOARD_ERROR_CODES.MECHANIC_WRONG_ROLE,
      message: `Employee ${mechanicId} is not plannable (role: ${mechanic.role})`,
    });
  }

  if (!mechanic.is_active) {
    throw new NotFoundException({
      code: WORKSHOP_BOARD_ERROR_CODES.MECHANIC_INACTIVE,
      message: `Employee ${mechanicId} is inactive`,
    });
  }

  if (!worksAtSite(mechanic.workSchedules, siteId)) {
    throw new UnprocessableEntityException({
      code: WORKSHOP_BOARD_ERROR_CODES.MECHANIC_NOT_AT_SITE,
      message: `Employee ${mechanicId} does not work at this site`,
    });
  }
}

async function assertAssignableBay(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  bayId: string,
): Promise<void> {
  const bay = await tx.bay.findFirst({
    where: { id: bayId, tenant_id: tenantId, site_id: siteId },
    select: { id: true, is_active: true },
  });

  if (!bay) {
    throw new NotFoundException({
      code: WORKSHOP_BOARD_ERROR_CODES.BAY_NOT_FOUND,
      message: `Bay ${bayId} not found`,
    });
  }

  if (!bay.is_active) {
    throw new NotFoundException({
      code: WORKSHOP_BOARD_ERROR_CODES.BAY_INACTIVE,
      message: `Bay ${bayId} is inactive`,
    });
  }
}

/**
 * Shared validation for board assign and INTAKE create. A missing, foreign or inactive
 * resource is a 404; a non-plannable employee or one of another site is a 422.
 */
export async function assertAssignableBoardResources({
  tx,
  tenantId,
  siteId,
  mechanicId,
  bayId,
}: AssignableBoardResources): Promise<void> {
  if (mechanicId !== undefined && mechanicId !== null) {
    await assertAssignableMechanic(tx, tenantId, siteId, mechanicId);
  }
  if (bayId !== undefined && bayId !== null) {
    await assertAssignableBay(tx, tenantId, siteId, bayId);
  }
}

/**
 * Net working hours of a mechanic on `today` (start to end minus break) from the schedule version
 * in force. Null when there is no schedule or its day is unusable; 0 on a non-working day.
 */
export function targetHoursForDay(
  currentSchedule: {
    days?: {
      weekday: number;
      is_working: boolean;
      start_time: string | null;
      end_time: string | null;
      break_minutes: number;
    }[];
  }[],
  today: Date,
): number | null {
  const days = currentSchedule[0]?.days;
  if (!days) {
    return null;
  }
  const isoWeekday = today.getUTCDay() === 0 ? 7 : today.getUTCDay();
  const day = days.find((entry) => entry.weekday === isoWeekday);
  if (!day) {
    return null;
  }
  if (!day.is_working) {
    return 0;
  }
  if (day.start_time == null || day.end_time == null) {
    return null;
  }
  try {
    return (
      Math.round(
        (workdayMinutesFromTimes(
          day.start_time,
          day.end_time,
          day.break_minutes,
        ) /
          60) *
          100,
      ) / 100
    );
  } catch {
    return null;
  }
}
