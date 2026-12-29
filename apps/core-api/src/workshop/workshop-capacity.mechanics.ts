import { LeaveDayPart, Prisma } from '@prisma/client';
import { combinedDayPart } from '../hr/hr-attendance-leave.js';
import { expectedMinutesForScheduleDay } from '../hr/hr-work-schedule.time.js';
import type { WorkshopCapacityMechanicDto } from './dto/workshop-capacity.dto.js';
import {
  bookedHoursAhead,
  hoursAheadUntil,
} from './workshop-capacity.ahead.js';
import {
  buildCapacityCell,
  compareOrders,
  openWindowHours,
  ZERO,
  type CapacityDayInput,
  type CapacityStaffing,
  type CapacityOrderRow,
} from './workshop-capacity.helpers.js';
import {
  isoWeekdayFromUtcDate,
  parseLocalDate,
} from './workshop-planner.time.js';

export type CapacityScheduleDay = {
  weekday: number;
  is_working: boolean;
  start_time: string | null;
  end_time: string | null;
  break_minutes: number;
};

/** One version of an employee's work schedule (effective_from as ISO date). */
export type CapacityScheduleVersion = {
  effectiveFrom: string;
  siteId: string | null;
  days: CapacityScheduleDay[];
};

export type CapacityMechanicInput = {
  id: string;
  name: string;
  schedules: CapacityScheduleVersion[];
  /** False for a deactivated mechanic (kept for orders, never counted as staff). */
  isActive?: boolean;
  /** AUT-3066: share of the scheduled hours that counts as capacity; absent = 100. */
  sharePercentOn?: (date: string) => number;
  /** Booked leave as inclusive ISO date ranges. */
  leaves: CapacityLeave[];
  /** AUT-3835: requests still awaiting a decision; they never reduce capacity. */
  pendingLeaves?: CapacityLeave[];
};

type CapacityLeave = {
  startOn: string;
  endOn: string;
  dayPart?: LeaveDayPart;
};

/** The version in force on `date`: the latest one that started on or before it. */
export function scheduleOn(
  schedules: CapacityScheduleVersion[],
  date: string,
): CapacityScheduleVersion | null {
  return schedules
    .filter((schedule) => schedule.effectiveFrom <= date)
    .reduce<CapacityScheduleVersion | null>(
      (latest, schedule) =>
        latest === null || schedule.effectiveFrom > latest.effectiveFrom
          ? schedule
          : latest,
      null,
    );
}

/** Whether the mechanic belongs to the site: no schedule or an unbound one counts. */
export function worksAtSiteOn(
  schedules: CapacityScheduleVersion[],
  date: string,
  siteId: string,
): boolean {
  const current = scheduleOn(schedules, date);
  return (
    current === null || current.siteId === null || current.siteId === siteId
  );
}

function scheduledDay(
  schedule: CapacityScheduleVersion,
  date: string,
): CapacityScheduleDay | undefined {
  const { year, month, day } = parseLocalDate(date);
  const weekday = isoWeekdayFromUtcDate(year, month, day);
  return schedule.days.find((entry) => entry.weekday === weekday);
}

/**
 * Hours a mechanic can work on a day: the work schedule's net hours, capped by
 * the site's open window (zero on closed days and holidays). Without any
 * schedule the open window applies, so a mechanic is never silently unavailable.
 */
export function mechanicDayCapacity(
  mechanic: CapacityMechanicInput,
  day: CapacityDayInput,
  siteId: string,
): Prisma.Decimal {
  const open = openWindowHours(day.hours);
  const schedule = scheduleOn(mechanic.schedules, day.date);
  if (schedule === null) {
    return open;
  }
  if (schedule.siteId !== null && schedule.siteId !== siteId) {
    return ZERO;
  }
  const scheduled = scheduledDay(schedule, day.date);
  if (!scheduled) {
    return ZERO;
  }
  const hours = new Prisma.Decimal(
    expectedMinutesForScheduleDay(scheduled),
  ).div(60);
  return Prisma.Decimal.min(hours, open);
}

function effectiveLeaveDayPart(
  mechanic: CapacityMechanicInput,
  date: string,
  leaves = mechanic.leaves,
): LeaveDayPart | null {
  const matching = leaves
    .filter((leave) => leave.startOn <= date && date <= leave.endOn)
    .map((leave, index) => ({
      id: `${mechanic.id}-${index}`,
      dayPart: leave.dayPart ?? LeaveDayPart.FULL,
    }));
  return combinedDayPart(matching);
}

/** AUT-3066: the part of a mechanic's clock hours that counts as capacity. */
function productiveShare(
  mechanic: CapacityMechanicInput,
  date: string,
): Prisma.Decimal {
  return new Prisma.Decimal(mechanic.sharePercentOn?.(date) ?? 100).div(100);
}

function leaveAdjustedCapacity(
  mechanic: CapacityMechanicInput,
  day: CapacityDayInput,
  siteId: string,
  dayPart: LeaveDayPart | null,
): Prisma.Decimal {
  if (dayPart === LeaveDayPart.FULL) return ZERO;
  const full = mechanicDayCapacity(mechanic, day, siteId).mul(
    productiveShare(mechanic, day.date),
  );
  return dayPart === null ? full : full.div(2);
}

/**
 * AUT-3837: what is left of a mechanic's `capacity` from now: the open time until
 * the shift ends; with afternoon leave the half day is used up from opening on.
 * Clock hours count by the productive share, as in `capacity`.
 * Undefined on other days than today.
 */
function mechanicHoursLeft(
  mechanic: CapacityMechanicInput,
  day: CapacityDayInput,
  capacity: Prisma.Decimal,
  dayPart: LeaveDayPart | null,
): Prisma.Decimal | undefined {
  if (!day.ahead) return undefined;
  const schedule = scheduleOn(mechanic.schedules, day.date);
  const shift = schedule ? scheduledDay(schedule, day.date) : undefined;
  const share = productiveShare(mechanic, day.date);
  const left = Prisma.Decimal.min(
    capacity,
    hoursAheadUntil(day.ahead, day.date, shift?.end_time ?? null).mul(share),
  );
  if (dayPart !== LeaveDayPart.AFTERNOON) return left;
  const unused = capacity.minus(day.ahead.elapsedHours.mul(share));
  return Prisma.Decimal.max(Prisma.Decimal.min(left, unused), ZERO);
}

/** AUT-3837: the time left without the mechanic's work that is still ahead. */
function mechanicFreeAhead(
  mechanic: CapacityMechanicInput,
  day: CapacityDayInput,
  capacity: Prisma.Decimal,
  dayPart: LeaveDayPart | null,
  orders: CapacityOrderRow[],
): Prisma.Decimal | undefined {
  const left = mechanicHoursLeft(mechanic, day, capacity, dayPart);
  if (!left || !day.ahead) return undefined;
  const free = left.minus(bookedHoursAhead(day.ahead, orders));
  return Prisma.Decimal.max(free, ZERO);
}

/**
 * What approving the open requests of the day would change: how many of them cost hours, and how many hours.
 */
function pendingLeaveEffect(
  roster: CapacityMechanicInput[],
  day: CapacityDayInput,
  siteId: string,
) {
  let count = 0;
  let hours = ZERO;
  for (const mechanic of roster) {
    const booked = leaveAdjustedCapacity(
      mechanic,
      day,
      siteId,
      effectiveLeaveDayPart(mechanic, day.date),
    );
    const afterApproval = (requests: CapacityLeave[]) =>
      leaveAdjustedCapacity(
        mechanic,
        day,
        siteId,
        effectiveLeaveDayPart(mechanic, day.date, [
          ...mechanic.leaves,
          ...requests,
        ]),
      );
    const requests = mechanic.pendingLeaves ?? [];
    hours = hours.plus(booked.minus(afterApproval(requests)));
    count += requests.filter((request) =>
      afterApproval([request]).lessThan(booked),
    ).length;
  }
  return { count, hours };
}

/**
 * Mechanics as rows, days as columns: booked hours against the hours the work
 * schedule offers, with booked leave as absence (zero capacity for full day,
 * half capacity for morning/afternoon).
 */
export function buildCapacityMechanics(input: {
  mechanics: CapacityMechanicInput[];
  days: CapacityDayInput[];
  orders: CapacityOrderRow[];
  siteId: string;
}): WorkshopCapacityMechanicDto[] {
  return input.mechanics.map((mechanic) => ({
    id: mechanic.id,
    name: mechanic.name,
    days: input.days.map((day) => {
      const dayPart = effectiveLeaveDayPart(mechanic, day.date);
      const capacity = leaveAdjustedCapacity(
        mechanic,
        day,
        input.siteId,
        dayPart,
      );
      const orders = input.orders
        .filter(
          (order) =>
            order.mechanicId === mechanic.id && order.localDate === day.date,
        )
        .sort(compareOrders);
      return {
        ...buildCapacityCell({
          date: day.date,
          capacity,
          freeCap: mechanicFreeAhead(mechanic, day, capacity, dayPart, orders),
          orders,
        }),
        absence: dayPart !== null ? ('LEAVE' as const) : null,
        absenceDayPart: dayPart,
      };
    }),
  }));
}

/**
 * Staffing per day for the day header and the pooled figures: the roster is the
 * active mechanics of the site; leave and days off remove them from the present
 * ones (half-day leave halves their hours). Undefined without a roster, so sites
 * without mechanics keep the bay window.
 */
export function buildCapacityStaffing(input: {
  mechanics: CapacityMechanicInput[];
  days: CapacityDayInput[];
  siteId: string;
}): CapacityStaffing | undefined {
  const staff = input.mechanics.filter(
    (mechanic) => mechanic.isActive !== false,
  );
  if (staff.length === 0) {
    return undefined;
  }
  return new Map(
    input.days.map((day) => {
      const roster = staff.filter((mechanic) =>
        worksAtSiteOn(mechanic.schedules, day.date, input.siteId),
      );
      const rosterWithLeave = roster.map((mechanic) => ({
        mechanic,
        dayPart: effectiveLeaveDayPart(mechanic, day.date),
      }));
      const absent = rosterWithLeave.filter(
        (
          entry,
        ): entry is {
          mechanic: CapacityMechanicInput;
          dayPart: LeaveDayPart;
        } => entry.dayPart !== null,
      );
      const hours = rosterWithLeave.map(({ mechanic, dayPart }) =>
        leaveAdjustedCapacity(mechanic, day, input.siteId, dayPart),
      );
      const hoursLeft =
        day.ahead &&
        rosterWithLeave.reduce((sum, { mechanic, dayPart }, index) => {
          const left = mechanicHoursLeft(mechanic, day, hours[index], dayPart);
          return sum.plus(left ?? ZERO);
        }, ZERO);
      return [
        day.date,
        {
          hoursLeft,
          hours: hours.reduce((sum, value) => sum.plus(value), ZERO),
          mechanicCount: roster.length,
          presentMechanicCount: hours.filter((value) => value.greaterThan(ZERO))
            .length,
          absentMechanicNames: absent.map((entry) => entry.mechanic.name),
          absentMechanics: absent.map((entry) => ({
            name: entry.mechanic.name,
            dayPart: entry.dayPart,
          })),
          pendingLeave: pendingLeaveEffect(roster, day, input.siteId),
        },
      ];
    }),
  );
}
