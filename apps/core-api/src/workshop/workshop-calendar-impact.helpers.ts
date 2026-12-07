import type { CalendarImpactConflictDto } from './dto/workshop-calendar-impact.dto.js';
import {
  effectiveHours,
  type EffectiveHours,
} from './workshop-planner.hours.js';
import {
  formatLocalDate,
  parseHhMm,
  parseLocalDate,
  zonedWallClockToUtc,
} from './workshop-planner.time.js';

export type CalendarSnapshot = {
  holidays: Parameters<typeof effectiveHours>[1];
  openings: Parameters<typeof effectiveHours>[2];
};

export type ScheduledOrderRow = {
  id: string;
  order_number: string;
  scheduled_start_at: Date;
  scheduled_end_at: Date;
  customer: {
    first_name: string;
    last_name: string;
    company_name: string | null;
  } | null;
};

function violation(
  hours: EffectiveHours,
  order: ScheduledOrderRow,
  timeZone: string,
  localDate: string,
): CalendarImpactConflictDto['reason'] | null {
  if (hours.isClosed || !hours.openTime || !hours.closeTime) {
    return 'CLOSED';
  }
  const { year, month, day } = parseLocalDate(localDate);
  const open = parseHhMm(hours.openTime);
  const close = parseHhMm(hours.closeTime);
  const windowStart = zonedWallClockToUtc(
    timeZone,
    year,
    month,
    day,
    open.hour,
    open.minute,
  );
  const windowEnd = zonedWallClockToUtc(
    timeZone,
    year,
    month,
    day,
    close.hour,
    close.minute,
  );
  return order.scheduled_start_at < windowStart ||
    order.scheduled_end_at > windowEnd
    ? 'OUTSIDE_HOURS'
    : null;
}

function customerName(order: ScheduledOrderRow): string | null {
  const customer = order.customer;
  if (!customer) {
    return null;
  }
  return (
    customer.company_name?.trim() ||
    `${customer.first_name} ${customer.last_name}`.trim() ||
    null
  );
}

/**
 * Appointments that the `next` calendar newly puts on a closed day or outside
 * the opening window. Appointments already in conflict under `current` are not
 * reported again: the change did not cause them.
 */
export function findCalendarConflicts(
  orders: ScheduledOrderRow[],
  timeZone: string,
  current: CalendarSnapshot,
  next: CalendarSnapshot,
): CalendarImpactConflictDto[] {
  const conflicts: CalendarImpactConflictDto[] = [];
  for (const order of orders) {
    const localDate = formatLocalDate(order.scheduled_start_at, timeZone);
    const before = violation(
      effectiveHours(localDate, current.holidays, current.openings),
      order,
      timeZone,
      localDate,
    );
    if (before) {
      continue;
    }
    const after = violation(
      effectiveHours(localDate, next.holidays, next.openings),
      order,
      timeZone,
      localDate,
    );
    if (!after) {
      continue;
    }
    conflicts.push({
      orderId: order.id,
      orderNumber: order.order_number,
      customerName: customerName(order),
      scheduledStartAt: order.scheduled_start_at.toISOString(),
      scheduledEndAt: order.scheduled_end_at.toISOString(),
      reason: after,
    });
  }
  return conflicts;
}
