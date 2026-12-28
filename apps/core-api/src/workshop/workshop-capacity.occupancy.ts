import { Prisma, type WorkshopOrderStatus } from '@prisma/client';
import {
  occupiedDates,
  ZERO,
  type CapacityOrderRow,
  type CapacitySourceOrder,
  type CapacityWindow,
} from './workshop-capacity.helpers.js';
import { isFinishedCapacityStatus } from './workshop-capacity.finished.js';
import { laborHoursOf } from './workshop-mechanic-hours.js';
import { floorOccupancy } from './workshop-floor-occupancy.js';
import { formatLocalDate } from './workshop-planner.time.js';
import {
  occupiedHours,
  openSegments,
  syntheticWindow,
  type TimeWindow,
} from './workshop-planner.window.js';

/** When an order stands on its bay: the windows of one local date, and all dates it touches. */
type Standing = {
  /** The booking check's window; finished work has none. */
  blocking?: TimeWindow;
  onDay: (date: string) => TimeWindow[];
  dates: string[];
};

/**
 * Adds to an order's rows how long it stands on its bay each day (AUT-3824),
 * clipped to opening hours minus break. Labor hours beyond the standing time are
 * the order's excess, shared over its days.
 */
export function withBayOccupancy(
  rows: CapacityOrderRow[],
  order: CapacitySourceOrder,
  week: CapacityWindow,
  now: Date,
): CapacityOrderRow[] {
  const standing = isFinishedCapacityStatus(order.status)
    ? finishedStanding(rows, order, week)
    : activeStanding(order, week, now);
  if (!standing) {
    return rows;
  }
  const { onDay, dates, blocking } = standing;
  const total = occupiedHours(dates.flatMap(onDay));
  // An appointment outside the opening hours has no standing time to compare with.
  const excess = total.isZero()
    ? ZERO
    : Prisma.Decimal.max(laborHoursOf(order.tasks).minus(total), ZERO);
  return rows.map((row) => {
    const occupiedWindows = onDay(row.localDate);
    return {
      ...row,
      blocking,
      occupiedWindows,
      excessLaborHours: total.isZero()
        ? ZERO
        : excess.mul(occupiedHours(occupiedWindows)).div(total),
    };
  });
}

/**
 * The planner's floor rule. Days before today show the planned appointment, as
 * the rule holds nothing in the past.
 */
function activeStanding(
  order: CapacitySourceOrder,
  week: CapacityWindow,
  now: Date,
): Standing | null {
  const today = dayWindow(week.today, week);
  const held = floorOccupancy(
    { ...order, status: order.status as WorkshopOrderStatus },
    today,
    now,
  );
  if (!held) {
    return null;
  }
  const planned = plannedWindow(order) ?? held.window;
  // Before today only the planned appointment counts, so the gap between its end
  // and today is not walked: the day walk is capped and would lose today.
  const heldFromToday = {
    start: held.window.start > today.start ? held.window.start : today.start,
    end: held.window.end,
  };
  return {
    blocking: held.window,
    onDay: (date) =>
      openSegments(
        week.timezone,
        date,
        week.hoursFor(date),
        date < week.today ? planned : held.window,
      ),
    // A week without today shows no held time, so it must not dilute the excess.
    dates: coveredDates(
      week.dates.includes(week.today) ? [planned, heldFromToday] : [planned],
      week,
    ),
  };
}

/**
 * Finished work keeps its planned appointment (AUT-3827). A walk-in or overdue
 * order also keeps the day it was completed, which it held while on the floor,
 * so completing it never frees the bay.
 */
function finishedStanding(
  rows: CapacityOrderRow[],
  order: CapacitySourceOrder,
  week: CapacityWindow,
): Standing {
  const planned = plannedWindow(order);
  const spans = planned ? [planned] : [];
  const done = order.completedOn;
  if (done && rows.some((row) => row.localDate === done)) {
    const completion = dayWindow(done, week);
    if (!planned || planned.end <= completion.start) {
      spans.push(completion);
    }
  }
  return {
    onDay: (date) =>
      spans.flatMap((span) =>
        openSegments(week.timezone, date, week.hoursFor(date), span),
      ),
    dates: coveredDates(spans, week),
  };
}

function dayWindow(date: string, week: CapacityWindow): TimeWindow {
  return syntheticWindow(week.timezone, date, week.hoursFor(date));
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
