import { Prisma } from '@prisma/client';
import { daysOverdue } from '../../finance/receivables/receivables-bucket.js';
import { halfUpTax } from '../../invoices/invoice-snapshot-v2.js';
import {
  calendarDateInTimeZone,
  DEFAULT_INVOICE_TIME_ZONE,
} from '../helpers/invoice-number.helpers.js';

import Decimal = Prisma.Decimal;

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
  lines: { select: { net_amount: true, tax_rate: true } },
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

/** Net and gross as the collective invoice adds them up: VAT once per rate on the summed net. */
function sumLines(deliveries: readonly UnbilledDelivery[]) {
  const netByRate = new Map<string, Decimal>();
  for (const line of deliveries.flatMap((delivery) => delivery.lines)) {
    const rate = line.tax_rate.toFixed(2);
    const before = netByRate.get(rate) ?? new Decimal(0);
    netByRate.set(rate, before.add(line.net_amount));
  }
  let net = new Decimal(0);
  let tax = new Decimal(0);
  for (const [rate, rateNet] of netByRate) {
    net = net.add(rateNet);
    tax = tax.add(halfUpTax(rateNet, new Decimal(rate)));
  }
  return { net: net.toFixed(2), gross: net.add(tax).toFixed(2) };
}

function toGroup(
  deliveries: readonly UnbilledDelivery[],
  now: Date,
): UnbilledDeliveryGroup {
  const [first] = deliveries;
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
    ...sumLines(deliveries),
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
