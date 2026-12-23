import { WorkshopOrderStatus } from '@prisma/client';
import {
  isOnFloor,
  type FloorOccupancyOrder,
} from './workshop-floor-occupancy.js';
import type { TimeWindow } from './workshop-planner.window.js';

/** An order without planned labor time is only checked against the current minute (AUT-3749). */
const NOW_ONLY_MS = 60_000;

/**
 * Time a board assignment of an order without its own appointment needs the bay: from now (opening time before
 * opening) for its open planned labor hours. After closing it starts in the last open minute, so a car that is
 * still standing on the bay keeps blocking it.
 */
export function unscheduledBayRange(
  now: Date,
  todayWindow: TimeWindow,
  openHours: number,
): TimeWindow {
  const start = Math.min(
    Math.max(now.getTime(), todayWindow.start.getTime()),
    todayWindow.end.getTime() - NOW_ONLY_MS,
  );
  const duration = Math.max(Math.round(openHours * 3_600_000), NOW_ONLY_MS);
  return { start: new Date(start), end: new Date(start + duration) };
}

/**
 * A car in Annahme / In Bearbeitung can be standing on the bay although its appointment starts later: its
 * occupancy then starts at `from` and still ends at the planned end. Work in progress counts whatever the planned
 * day; an intake only when it is planned before `todayEnd`, not when it was moved to a later day.
 */
export function holdBayFromForCarsOnFloor<T extends FloorOccupancyOrder>(
  orders: T[],
  from: Date,
  todayEnd: Date,
): T[] {
  return orders.map((order) => {
    const start = order.scheduled_start_at;
    const onTheBay =
      isOnFloor(order.status) &&
      start !== null &&
      start > from &&
      (order.status === WorkshopOrderStatus.IN_PROGRESS || start < todayEnd);
    return onTheBay ? { ...order, scheduled_start_at: from } : order;
  });
}

/** Earliest start in [from, until): the next booking of the bay after the checked range. */
export function nextBookedStart(
  windows: ReadonlyArray<{ start: Date }>,
  from: Date,
  until: Date,
): Date | null {
  const starts = windows
    .map((window) => window.start.getTime())
    .filter((start) => start >= from.getTime() && start < until.getTime());
  return starts.length > 0 ? new Date(Math.min(...starts)) : null;
}
