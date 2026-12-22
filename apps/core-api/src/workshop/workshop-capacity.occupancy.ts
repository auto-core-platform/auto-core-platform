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
  const today = syntheticWindow(
    week.timezone,
    week.today,
    week.hoursFor(week.today),
  );
  const held = floorOccupancy(
    { ...order, status: order.status as WorkshopOrderStatus },
    today,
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
  // Before today only the planned appointment counts, so the gap between its end
  // and today is not walked: the day walk is capped and would lose today.
  const heldFromToday = {
    start: held.window.start > today.start ? held.window.start : today.start,
    end: held.window.end,
  };
  // A week without today shows no held time, so it must not dilute the excess.
  const standing = week.dates.includes(week.today)
    ? [planned, heldFromToday]
    : [planned];
  const total = occupiedHours(coveredDates(standing, week).flatMap(onDay));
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

/** Local dates the windows touch, each once; an empty window touches none. */
function coveredDates(windows: TimeWindow[], week: CapacityWindow): string[] {
  const dates = windows
    .filter(({ start, end }) => start < end)
    .flatMap(({ start, end }) =>
      occupiedDates(
        formatLocalDate(start, week.timezone),
        { scheduled_start_at: start, scheduled_end_at: end },
        week,
      ),
    );
  return [...new Set(dates)];
}
