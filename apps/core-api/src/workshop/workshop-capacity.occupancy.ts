import { Prisma, type WorkshopOrderStatus } from '@prisma/client';
import {
  occupiedDates,
  sumPlannedLaborHours,
  ZERO,
  type CapacityOrderRow,
  type CapacitySourceOrder,
  type CapacityWindow,
} from './workshop-capacity.helpers.js';
import { floorOccupancy } from './workshop-floor-occupancy.js';
import { formatLocalDate } from './workshop-planner.time.js';
import {
  occupiedHours,
  openSegments,
  syntheticWindow,
  type TimeWindow,
} from './workshop-planner.window.js';

/**
 * Adds to an order's rows how long it stands on its bay each day (AUT-3824):
 * the planner's occupancy rule, clipped to opening hours minus break. Days before
 * today show the planned appointment, as the floor rule holds nothing in the past.
 * Labor hours beyond the standing time are the order's excess, shared over its days.
 */
export function withBayOccupancy(
  rows: CapacityOrderRow[],
  order: CapacitySourceOrder,
  week: CapacityWindow,
  now: Date,
): CapacityOrderRow[] {
  const held = floorOccupancy(
    { ...order, status: order.status as WorkshopOrderStatus },
    syntheticWindow(week.timezone, week.today, week.hoursFor(week.today)),
    now,
  );
  if (!held) {
    return rows;
  }
  const planned = plannedWindow(order) ?? held.window;
  const onDay = (date: string) =>
    openSegments(
      week.timezone,
      date,
      week.hoursFor(date),
      date < week.today ? planned : held.window,
    );
  const total = occupiedHours(
    coveredDates([planned, held.window], week).flatMap(onDay),
  );
  // An appointment outside the opening hours has no standing time to compare with.
  const excess = total.isZero()
    ? ZERO
    : Prisma.Decimal.max(sumPlannedLaborHours(order.tasks).minus(total), ZERO);
  return rows.map((row) => {
    const occupiedWindows = onDay(row.localDate);
    return {
      ...row,
      occupiedWindows,
      excessLaborHours: total.isZero()
        ? ZERO
        : excess.mul(occupiedHours(occupiedWindows)).div(total),
    };
  });
}

function plannedWindow(order: CapacitySourceOrder): TimeWindow | null {
  const start = order.scheduled_start_at;
  const end = order.scheduled_end_at;
  return start && end ? { start, end } : null;
}

/** Local dates from the earliest start to the latest end of the windows. */
function coveredDates(windows: TimeWindow[], week: CapacityWindow): string[] {
  const start = new Date(Math.min(...windows.map((w) => w.start.getTime())));
  const end = new Date(Math.max(...windows.map((w) => w.end.getTime())));
  return occupiedDates(
    formatLocalDate(start, week.timezone),
    { scheduled_start_at: start, scheduled_end_at: end },
    week,
  );
}
