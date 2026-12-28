import { WorkshopOrderStatus } from '@prisma/client';
import {
  addIsoDays,
  parseLocalDate,
  zonedWallClockToUtc,
} from './workshop-planner.time.js';

export const ACTIVE_ORDER_STATUSES: WorkshopOrderStatus[] = [
  WorkshopOrderStatus.SCHEDULED,
  WorkshopOrderStatus.INTAKE,
  WorkshopOrderStatus.IN_PROGRESS,
];

export const BOARD_TIME_ZONE = 'Europe/Vienna';

/** UTC instant at which the day after `isoDate` starts in the board time zone. */
export function endOfBoardDayUtc(isoDate: string): Date {
  const { year, month, day } = parseLocalDate(addIsoDays(isoDate, 1));
  return zonedWallClockToUtc(BOARD_TIME_ZONE, year, month, day, 0, 0);
}

/** Open orders the board shows for the day ending at `dayEnd`: appointments up to then, the floor and unplanned ones. */
export function boardActiveScope(dayEnd: Date) {
  return {
    status: { in: ACTIVE_ORDER_STATUSES },
    OR: [
      { status: { not: WorkshopOrderStatus.SCHEDULED } },
      { scheduled_start_at: null },
      { scheduled_start_at: { lt: dayEnd } },
    ],
    // AUT-4621: a car with the customer is not on the yard; it shows again on the day of its next visit.
    AND: [
      {
        OR: [
          { car_with_customer_since: null },
          { scheduled_start_at: { lt: dayEnd } },
        ],
      },
    ],
  };
}
