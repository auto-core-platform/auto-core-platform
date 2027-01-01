import { Prisma } from '@prisma/client';
import { viennaIsoDay } from '../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import type { PurchaseInvoiceDueFilter } from './purchase-invoice-due.js';
import { UNRELEASED_HOLD } from './purchase-invoice-hold.js';
import {
  ACTIVE_REVERSALS_INCLUDE,
  PURCHASE_INVOICE_LIST_LINES,
} from './purchase-invoice-payment.helpers.js';
import {
  findAcrossBuckets,
  skontoDeadlineSortBuckets,
} from './purchase-invoice-skonto-sort.js';

type PayDates = { id: string; due_date: Date; skonto_deadline: Date | null };

const include = {
  vendor: true,
  payments: { where: { cancelled_at: null } },
  lines: PURCHASE_INVOICE_LIST_LINES,
  reversals: ACTIVE_REVERSALS_INCLUDE,
  holds: UNRELEASED_HOLD,
} satisfies Prisma.PurchaseInvoiceInclude;

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

/** The next date that needs money: a Skonto deadline still ahead and before the due date, else the due date. */
function nextPayDay(row: PayDates, today: string): string {
  const due = isoDay(row.due_date);
  const skonto = row.skonto_deadline && isoDay(row.skonto_deadline);
  return skonto && skonto >= today && skonto < due ? skonto : due;
}

/** Ids ordered by the next pay date (Europe/Vienna "today"), ties by id so pages neither skip nor repeat. */
export function payWeekOrder(
  rows: readonly PayDates[],
  now: Date,
  direction: Prisma.SortOrder,
): string[] {
  const today = viennaIsoDay(now);
  const sign = direction === 'desc' ? -1 : 1;
  return rows
    .map((row) => ({ id: row.id, day: nextPayDay(row, today) }))
    .sort(
      (a, b) => sign * (a.day.localeCompare(b.day) || a.id.localeCompare(b.id)),
    )
    .map((row) => row.id);
}

type OffsetRowsQuery = {
  tenantId: string;
  where: Prisma.PurchaseInvoiceWhereInput;
  /** `null`: the Skonto deadline sort, which pages over its own buckets (AUT-2766). */
  orderBy: Prisma.PurchaseInvoiceOrderByWithRelationInput[] | null;
  due: PurchaseInvoiceDueFilter | undefined;
  sortBy: string;
  order: Prisma.SortOrder;
  skip: number;
  take: number;
};

/**
 * One offset page of incoming bills with its total. "Pay this week" sorted by date orders by the next pay date,
 * which the database cannot sort by, so the (small) set of open ids is ordered here before the page is loaded.
 */
export async function fetchPurchaseInvoiceOffsetRows(
  prisma: Pick<Prisma.TransactionClient, 'purchaseInvoice'>,
  query: OffsetRowsQuery,
) {
  const { tenantId, where, orderBy, skip, take } = query;
  if (orderBy === null) {
    return findAcrossBuckets(
      skontoDeadlineSortBuckets(where, query.order, new Date()),
      { skip, take },
      {
        count: (bucketWhere) =>
          prisma.purchaseInvoice.count({ where: bucketWhere }),
        findMany: (bucket, bucketSkip, bucketTake) =>
          prisma.purchaseInvoice.findMany({
            ...bucket,
            include,
            skip: bucketSkip,
            take: bucketTake,
          }),
      },
    );
  }
  if (query.due !== 'pay_week' || query.sortBy !== 'due_date') {
    return Promise.all([
      prisma.purchaseInvoice.findMany({
        where,
        include,
        orderBy,
        skip,
        take,
      }),
      prisma.purchaseInvoice.count({ where }),
    ]);
  }
  const dates = await prisma.purchaseInvoice.findMany({
    where,
    select: { id: true, due_date: true, skonto_deadline: true },
  });
  const pageIds = payWeekOrder(dates, new Date(), query.order).slice(
    skip,
    skip + take,
  );
  const rows = await prisma.purchaseInvoice.findMany({
    where: { id: { in: pageIds }, tenant_id: tenantId },
    include,
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  return [pageIds.flatMap((id) => byId.get(id) ?? []), dates.length] as const;
}
