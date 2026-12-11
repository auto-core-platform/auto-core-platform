import { Prisma } from '@prisma/client';
import { expectedMinutesForScheduleDay } from '../hr/hr-work-schedule.time.js';
import type { WorkshopCapacityMechanicDto } from './dto/workshop-capacity.dto.js';
import {
  buildCapacityCell,
  compareOrders,
  openWindowHours,
  ZERO,
  type CapacityDayInput,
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
  /** Booked leave as inclusive ISO date ranges. */
  leaves: { startOn: string; endOn: string }[];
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
  const { year, month, day: dayOfMonth } = parseLocalDate(day.date);
  const weekday = isoWeekdayFromUtcDate(year, month, dayOfMonth);
  const scheduled = schedule.days.find((entry) => entry.weekday === weekday);
  if (!scheduled) {
    return ZERO;
  }
  const hours = new Prisma.Decimal(
    expectedMinutesForScheduleDay(scheduled),
  ).div(60);
  return Prisma.Decimal.min(hours, open);
}

function isAway(mechanic: CapacityMechanicInput, date: string): boolean {
  return mechanic.leaves.some(
    (leave) => leave.startOn <= date && date <= leave.endOn,
  );
}

/**
 * Mechanics as rows, days as columns: booked hours against the hours the work
 * schedule offers, with booked leave as absence (zero capacity).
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
      const away = isAway(mechanic, day.date);
      return {
        ...buildCapacityCell({
          date: day.date,
          capacity: away
            ? ZERO
            : mechanicDayCapacity(mechanic, day, input.siteId),
          orders: input.orders
            .filter(
              (order) =>
                order.mechanicId === mechanic.id &&
                order.localDate === day.date,
            )
            .sort(compareOrders),
        }),
        absence: away ? ('LEAVE' as const) : null,
      };
    }),
  }));
}
