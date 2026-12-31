import type { Prisma } from '@prisma/client';
import { daysOverdue } from '../../finance/receivables/receivables-bucket.js';
import {
  calendarDateInTimeZone,
  DEFAULT_INVOICE_TIME_ZONE,
} from '../helpers/invoice-number.helpers.js';
import {
  OPEN_DELIVERY_LINE_SELECT,
  openTotals,
} from './sales-delivery-open.js';

export const UNBILLED_DELIVERY_SELECT = {
  recipient_customer_id: true,
  recipient_customer: {
    select: {
      type: true,
      company_name: true,
      first_name: true,
      last_name: true,
    },
  },
  site_id: true,
  site: { select: { name: true, timezone: true } },
  delivery_date: true,
  lines: { select: OPEN_DELIVERY_LINE_SELECT },
} as const satisfies Prisma.SalesDeliverySelect;

export type UnbilledDelivery = Prisma.SalesDeliveryGetPayload<{
  select: typeof UNBILLED_DELIVERY_SELECT;
}>;

export interface UnbilledDeliveryGroup {
  recipient: UnbilledDelivery['recipient_customer'];
  recipient_customer_id: string;
  site_id: string;
  site_name: string;
  month: string;
  delivery_count: number;
  net: string;
  gross: string;
  oldest_delivery_date: string;
  age_days: number;
  month_finished: boolean;
}

/** A date column is midnight UTC of its calendar day. */
const dayOf = (delivery: UnbilledDelivery): string =>
  delivery.delivery_date.toISOString().slice(0, 10);

const monthOf = (day: string): string => day.slice(0, 7);

function toGroup(
  deliveries: readonly UnbilledDelivery[],
  now: Date,
): UnbilledDeliveryGroup {
  const [first] = deliveries;
  const { net, gross } = openTotals(
    deliveries.flatMap((delivery) => delivery.lines),
  );
  const oldest = deliveries.map(dayOf).sort()[0];
  const today = calendarDateInTimeZone(
    now,
    first.site.timezone || DEFAULT_INVOICE_TIME_ZONE,
  );
  return {
    recipient: first.recipient_customer,
    recipient_customer_id: first.recipient_customer_id,
    site_id: first.site_id,
    site_name: first.site.name,
    month: monthOf(oldest),
    delivery_count: deliveries.length,
    net: net.toFixed(2),
    gross: gross.toFixed(2),
    oldest_delivery_date: oldest,
    age_days: daysOverdue(oldest, today),
    month_finished: monthOf(oldest) < monthOf(today),
  };
}

/** One row per invoice recipient, site and month, oldest delivery first. */
export function groupUnbilledDeliveries(
  deliveries: readonly UnbilledDelivery[],
  now: Date,
): UnbilledDeliveryGroup[] {
  const groups = new Map<string, UnbilledDelivery[]>();
  for (const delivery of deliveries) {
    const key = [
      delivery.recipient_customer_id,
      delivery.site_id,
      monthOf(dayOf(delivery)),
    ].join('|');
    const group = groups.get(key);
    if (group) group.push(delivery);
    else groups.set(key, [delivery]);
  }
  return [...groups.values()]
    .map((group) => toGroup(group, now))
    .sort(
      (left, right) =>
        left.month.localeCompare(right.month) ||
        left.oldest_delivery_date.localeCompare(right.oldest_delivery_date),
    );
}
