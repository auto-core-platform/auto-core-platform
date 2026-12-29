import {
  liveOrderSharesDay,
  type AppointmentWindow,
  type LiveOrderDays,
} from '../workshop/workshop-intake-scheduled.helpers.js';
import type { BookingRequestOpenOrderDto } from './dto/online-booking-requests.dto.js';
import {
  customerDisplayName,
  requesterMatchesCustomer,
  type RequesterContact,
  type RequesterCustomer,
} from './online-booking-requester.js';

export type PlateLiveOrder = LiveOrderDays & {
  id: string;
  order_number: string;
  customer: (NonNullable<RequesterCustomer> & { email: string | null }) | null;
};

/**
 * The order the card names (AUT-3776): the one on the requested days, which the request should join, else the
 * earliest one, next to which a separate appointment can be booked.
 */
export function toOpenOrder(
  orders: PlateLiveOrder[] | undefined,
  window: AppointmentWindow,
  timeZone: string,
  now: Date,
  requester: RequesterContact,
): BookingRequestOpenOrderDto | null {
  if (!orders?.length) return null;
  const sameDay = orders.find((order) =>
    liveOrderSharesDay(order, window, timeZone, now),
  );
  const shown = sameDay ?? orders[0];
  return {
    id: shown.id,
    orderNumber: shown.order_number,
    scheduledStartAt: shown.scheduled_start_at?.toISOString() ?? null,
    separateAllowed: !sameDay,
    customerName: customerDisplayName(shown.customer),
    requesterMatches: requesterMatchesCustomer(requester, shown.customer),
  };
}
