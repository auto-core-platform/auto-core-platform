import { WorkshopLineItemType, type Prisma } from '@prisma/client';
import { findOccupyingHolds } from './workshop-booking-holds.js';
import { loadCompletionDays } from './workshop-capacity.finished.js';
import {
  holdToCapacitySource,
  sumHours,
  toCapacityOrderRows,
} from './workshop-capacity.helpers.js';
import { buildCapacityStaffing } from './workshop-capacity.mechanics.js';
import {
  capacityOrderFilter,
  loadCapacityMechanics,
} from './workshop-capacity.queries.js';
import { effectiveHours } from './workshop-planner.hours.js';
import type { FindWorkshopSlotsInput } from './workshop-planner.slots.js';
import {
  addIsoDays,
  eachLocalDate,
  formatLocalDate,
  parseLocalDate,
  zonedWallClockToUtc,
} from './workshop-planner.time.js';
import type { PlannerRange } from './workshop-planner.window.js';

type MechanicHoursDb = Pick<
  Prisma.TransactionClient,
  | 'domainEvent'
  | 'employee'
  | 'employeeProductivity'
  | 'leaveRequest'
  | 'workshopOrder'
  | 'workshopBookingRequest'
>;

/**
 * Free mechanic minutes per local date of the range, by the capacity table's own rules: the present mechanics'
 * hours minus all planned labor and online holds of the site. Undefined when the site has no mechanics.
 */
export async function loadMechanicFreeMinutes(
  db: MechanicHoursDb,
  input: Pick<
    FindWorkshopSlotsInput,
    'timeZone' | 'openingHours' | 'holidays' | 'range' | 'now'
  > & { tenantId: string; siteId: string },
): Promise<ReadonlyMap<string, number> | undefined> {
  const { tenantId, siteId, timeZone, now } = input;
  const dates = eachLocalDate(input.range.from, input.range.to, timeZone);
  if (dates.length === 0) {
    return undefined;
  }
  const hoursFor = (date: string) =>
    effectiveHours(date, input.holidays, input.openingHours);
  const staffing = buildCapacityStaffing({
    mechanics: await loadCapacityMechanics(db, {
      tenantId,
      siteId,
      dates,
      orderMechanicIds: [],
    }),
    days: dates.map((date) => ({ date, hours: hoursFor(date) })),
    siteId,
  });
  if (!staffing) {
    return undefined;
  }

  // Whole local days: work outside the searched window still uses up the day's hours.
  const days: PlannerRange = {
    from: localMidnight(timeZone, dates[0]),
    to: localMidnight(timeZone, addIsoDays(dates[dates.length - 1], 1)),
  };
  const today = formatLocalDate(now, timeZone);
  const completionDays = await loadCompletionDays(db, {
    tenantId,
    siteId,
    ...days,
    timezone: timeZone,
  });
  const [orders, holds] = await Promise.all([
    db.workshopOrder.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        ...capacityOrderFilter(days, dates.includes(today), [
          ...completionDays.keys(),
        ]),
      },
      select: {
        id: true,
        order_number: true,
        status: true,
        bay_id: true,
        mechanic_id: true,
        scheduled_start_at: true,
        scheduled_end_at: true,
        vehicle: { select: { plate: true } },
        tasks: {
          where: { tenant_id: tenantId },
          select: {
            line_items: {
              where: {
                tenant_id: tenantId,
                type: WorkshopLineItemType.LABOR,
              },
              select: {
                quantity: true,
                is_fixed_price: true,
                standard_aw: true,
              },
            },
          },
        },
      },
    }),
    findOccupyingHolds(db, { tenantId, siteId, now, overlapping: days }),
  ]);
  const week = { timezone: timeZone, today, dates, hoursFor };
  const booked = [
    ...orders.map((order) => ({
      ...order,
      completedOn: completionDays.get(order.id) ?? null,
    })),
    ...holds.map(holdToCapacitySource),
  ].flatMap((order) => toCapacityOrderRows(order, week));
  return new Map(
    [...staffing].map(([date, day]) => [
      date,
      day.hours
        .minus(sumHours(booked.filter((row) => row.localDate === date)))
        .times(60)
        .toNumber(),
    ]),
  );
}

function localMidnight(timeZone: string, isoDate: string): Date {
  const { year, month, day } = parseLocalDate(isoDate);
  return zonedWallClockToUtc(timeZone, year, month, day, 0, 0);
}
