import type { Prisma } from '@prisma/client';
import {
  addWorkingDays,
  isWorkingDay,
  type CalendarHoliday,
  type WorkingDayCalendar,
} from '../common/calendar/working-days.js';
import {
  calendarDateInTimeZone,
  resolveSiteTimeZone,
} from '../sales/helpers/invoice-number.helpers.js';

/** Suppliers do not deliver on weekends, whatever the shop's own opening hours say. */
const SUPPLIER_WEEK = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
  weekday,
  is_closed: weekday > 5,
}));

export interface VendorDeliveryTerms {
  delivery_lead_days?: number | null;
  order_cutoff_time?: string | null;
}

function timeOfDay(now: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
  }).format(now);
}

/**
 * AUT-3723: the delivery day (`yyyy-MM-dd`) of an order placed `now`, or null when the supplier has no lead time.
 * Before the cut-off the order counts today, otherwise from the next working day; then the lead time in working
 * days is added. Weekends and the site's closed holidays are no working days.
 */
export function suggestDeliveryDay(input: {
  now: Date;
  timeZone: string;
  terms: VendorDeliveryTerms;
  holidays: readonly CalendarHoliday[];
}): string | null {
  const leadDays = input.terms.delivery_lead_days;
  if (leadDays === null || leadDays === undefined) return null;
  const calendar: WorkingDayCalendar = {
    openingHours: SUPPLIER_WEEK,
    holidays: input.holidays.filter((holiday) => holiday.is_closed),
  };
  const today = calendarDateInTimeZone(input.now, input.timeZone);
  const cutoff = input.terms.order_cutoff_time;
  const countsToday =
    isWorkingDay(today, calendar) &&
    (!cutoff || timeOfDay(input.now, input.timeZone) < cutoff);
  const orderDay = countsToday ? today : addWorkingDays(today, 1, calendar);
  if (orderDay === null || leadDays === 0) return orderDay;
  return addWorkingDays(orderDay, leadDays, calendar);
}

type SuggestionDb = Pick<
  Prisma.TransactionClient,
  'site' | 'vendor' | 'workshopHoliday'
>;

/**
 * The `expected_delivery_date` to spread into the data of a new draft order: empty without a lead time.
 * `terms` saves the lookup when the caller has the vendor row already.
 */
export async function suggestedDeliveryData(
  db: SuggestionDb,
  order: { tenantId: string; siteId: string; vendorId: string },
  terms?: VendorDeliveryTerms | null,
): Promise<{ expected_delivery_date?: Date }> {
  const vendorTerms =
    terms ??
    (await db.vendor.findFirst({
      where: { id: order.vendorId, tenant_id: order.tenantId },
      select: { delivery_lead_days: true, order_cutoff_time: true },
    }));
  if (typeof vendorTerms?.delivery_lead_days !== 'number') return {};
  const [timeZone, holidays] = await Promise.all([
    resolveSiteTimeZone(db, order.tenantId, order.siteId),
    db.workshopHoliday.findMany({
      where: { tenant_id: order.tenantId, site_id: order.siteId },
    }),
  ]);
  const day = suggestDeliveryDay({
    now: new Date(),
    timeZone,
    terms: vendorTerms,
    holidays,
  });
  return day
    ? { expected_delivery_date: new Date(`${day}T00:00:00.000Z`) }
    : {};
}
