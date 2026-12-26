import { WorkshopOrderStatus } from '@prisma/client';
import type { TimeWindow } from './workshop-planner.window.js';

const FLOOR_STATUSES: WorkshopOrderStatus[] = [
  WorkshopOrderStatus.INTAKE,
  WorkshopOrderStatus.IN_PROGRESS,
];

export type FloorOccupancyOrder = {
  status: WorkshopOrderStatus;
  scheduled_start_at: Date | null;
  scheduled_end_at: Date | null;
  /** AUT-4621: set while the customer has the car; such an order holds only its planned window. */
  car_with_customer_since?: Date | null;
};

export type FloorOccupancy = {
  window: TimeWindow;
  /** Planned end that has passed while the order is still on the floor (AUT-2409). */
  overdueSince: Date | null;
};

/** True for orders in Annahme / In Bearbeitung: they hold their bay until they are closed. */
export function isOnFloor(status: WorkshopOrderStatus): boolean {
  return FLOOR_STATUSES.includes(status);
}

/** True when the car of the order really stands in the workshop. */
export function isCarOnFloor(
  order: Pick<FloorOccupancyOrder, 'status' | 'car_with_customer_since'>,
): boolean {
  return isOnFloor(order.status) && !order.car_with_customer_since;
}

/**
 * The one occupancy rule for planner, slot search, online booking and the booking check (AUT-2409):
 * a booked order holds its planned window; an order on the floor whose planned end has passed keeps its bay
 * from today's opening (or its start, when it ended today) until today's closing time; an order on the floor without a window holds today. Null when it holds nothing.
 */
export function floorOccupancy(
  order: FloorOccupancyOrder,
  todayWindow: TimeWindow,
  now: Date,
): FloorOccupancy | null {
  const start = order.scheduled_start_at;
  const end = order.scheduled_end_at;
  if (start && end) {
    if (isCarOnFloor(order) && end <= now) {
      // Only the time from today on is held: a planned end on an earlier day leaves the past free.
      return {
        window: {
          start: end < todayWindow.start ? todayWindow.start : start,
          end: end > todayWindow.end ? end : todayWindow.end,
        },
        overdueSince: end,
      };
    }
    return { window: { start, end }, overdueSince: null };
  }
  return isCarOnFloor(order)
    ? { window: todayWindow, overdueSince: null }
    : null;
}
