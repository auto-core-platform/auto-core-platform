import { BadRequestException } from '@nestjs/common';
import { PurchaseInvoiceStatus, Prisma } from '@prisma/client';
import { viennaIsoDay } from '../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import { openAmount } from './purchase-invoice-payment.helpers.js';

import Decimal = Prisma.Decimal;

/**
 * `skonto`: the Skonto deadline falls into the next 7 days (AUT-2587).
 * `pay_week`: the union of the three others (AUT-2768).
 */
export const PURCHASE_INVOICE_DUE_FILTERS = [
  'pay_week',
  'overdue',
  'due_soon',
  'skonto',
] as const;
export type PurchaseInvoiceDueFilter =
  (typeof PURCHASE_INVOICE_DUE_FILTERS)[number];

/** Bills due within this many days (inclusive, today included) count as "due soon". */
export const PURCHASE_INVOICE_DUE_SOON_DAYS = 7;

export function assertValidPurchaseInvoiceDue(due?: string): void {
  if (
    due !== undefined &&
    !PURCHASE_INVOICE_DUE_FILTERS.includes(due as never)
  ) {
    throw new BadRequestException(
      'The due filter value must be pay_week, overdue, due_soon or skonto.',
    );
  }
}

function addDays(isoDay: string, days: number): Date {
  return new Date(Date.parse(`${isoDay}T00:00:00.000Z`) + days * 86_400_000);
}

/** Day boundaries of "today" in Europe/Vienna as UTC-midnight dates (due dates are calendar days). */
function dueBounds(now: Date) {
  const today = viennaIsoDay(now);
  return {
    today: addDays(today, 0),
    /** Exclusive end: the whole last day counts, also for due dates carrying a time of day. */
    soonEnd: addDays(today, PURCHASE_INVOICE_DUE_SOON_DAYS + 1),
  };
}

/** Where part of a due filter: only posted bills (open amount) can be overdue or due soon. */
export function purchaseInvoiceDueWhere(
  due: PurchaseInvoiceDueFilter,
  now: Date,
): Prisma.PurchaseInvoiceWhereInput {
  const { today, soonEnd } = dueBounds(now);
  if (due === 'pay_week') {
    return {
      status: PurchaseInvoiceStatus.POSTED,
      // Under AND, so the search's own OR in the list where does not replace this one.
      AND: [
        {
          OR: [
            { due_date: { lt: soonEnd } },
            { skonto_deadline: { gte: today, lt: soonEnd } },
          ],
        },
      ],
    };
  }
  if (due === 'skonto') {
    return {
      status: PurchaseInvoiceStatus.POSTED,
      skonto_deadline: { gte: today, lt: soonEnd },
    };
  }
  return {
    status: PurchaseInvoiceStatus.POSTED,
    due_date: due === 'overdue' ? { lt: today } : { gte: today, lt: soonEnd },
  };
}

export type PurchaseInvoiceSummaryBucket = { count: number; amount: string };

export type PurchaseInvoiceSummary = {
  open: PurchaseInvoiceSummaryBucket;
  overdue: PurchaseInvoiceSummaryBucket;
  due_soon: PurchaseInvoiceSummaryBucket;
  /** Bills whose Skonto deadline falls into the next 7 days (matches the `skonto` due filter). */
  skonto: PurchaseInvoiceSummaryBucket;
  /** Overdue, due soon or Skonto ending soon, each bill once (matches the `pay_week` due filter). */
  pay_week: PurchaseInvoiceSummaryBucket;
};

type SummaryRow = {
  total_amount: Prisma.Decimal.Value;
  due_date: Date;
  skonto_deadline: Date | null;
  payments: readonly {
    amount: Prisma.Decimal.Value;
    discount_amount: Prisma.Decimal.Value;
    cancelled_at?: Date | null;
  }[];
};

const isWithin = (day: Date | null, from: Date, before: Date): boolean =>
  day !== null && day >= from && day < before;

/** Open, overdue and due-soon sums of POSTED bills (drafts, paid and cancelled never count). */
export function summarizePurchaseInvoices(
  rows: readonly SummaryRow[],
  now: Date,
): PurchaseInvoiceSummary {
  const { today, soonEnd } = dueBounds(now);
  const sums = {
    open: { count: 0, amount: new Decimal(0) },
    overdue: { count: 0, amount: new Decimal(0) },
    due_soon: { count: 0, amount: new Decimal(0) },
    skonto: { count: 0, amount: new Decimal(0) },
    pay_week: { count: 0, amount: new Decimal(0) },
  };
  const add = (key: keyof typeof sums, amount: Decimal) => {
    sums[key].count += 1;
    sums[key].amount = sums[key].amount.plus(amount);
  };
  for (const row of rows) {
    const open = openAmount(row.total_amount, row.payments);
    if (!open.gt(0)) continue;
    add('open', open);
    if (row.due_date < today) add('overdue', open);
    else if (row.due_date < soonEnd) add('due_soon', open);
    const skontoEndsSoon = isWithin(row.skonto_deadline, today, soonEnd);
    if (skontoEndsSoon) add('skonto', open);
    if (row.due_date < soonEnd || skontoEndsSoon) add('pay_week', open);
  }
  return {
    open: { count: sums.open.count, amount: sums.open.amount.toFixed(2) },
    overdue: {
      count: sums.overdue.count,
      amount: sums.overdue.amount.toFixed(2),
    },
    due_soon: {
      count: sums.due_soon.count,
      amount: sums.due_soon.amount.toFixed(2),
    },
    skonto: {
      count: sums.skonto.count,
      amount: sums.skonto.amount.toFixed(2),
    },
    pay_week: {
      count: sums.pay_week.count,
      amount: sums.pay_week.amount.toFixed(2),
    },
  };
}
