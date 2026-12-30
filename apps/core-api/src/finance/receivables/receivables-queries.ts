import { Prisma } from '@prisma/client';
import {
  RECEIVABLE_BUCKETS,
  type ReceivableBucket,
} from './receivables-bucket.js';
import type { OpenBalance } from './receivables-items.js';

export type CustomerAggregate = {
  id: string;
  openTotal: Prisma.Decimal;
  overdueTotal: Prisma.Decimal;
  oldestDueDay: string | null;
  invoiceCount: number;
  nonEurInvoiceCount: number;
  buckets: Record<ReceivableBucket, Prisma.Decimal>;
};

export type BucketSummary = {
  bucket: ReceivableBucket;
  invoiceCount: number;
  outstanding: Prisma.Decimal;
};

const isEur = (item: OpenBalance): boolean => item.currency === 'EUR';

/**
 * Rows of the list and the CSV: credit rows only appear under the credit filter, so the hit count is the
 * number of open items and never includes a credit row.
 */
export function listableBalances(
  balances: readonly OpenBalance[],
  creditOnly: boolean | undefined,
): OpenBalance[] {
  return creditOnly
    ? [...balances]
    : balances.filter((item) => !isCreditItem(item));
}

/** AUT-4209: EUR outstanding of the open items among `ids`, the disputed share of the total. */
export function sumOutstandingOf(
  items: readonly OpenBalance[],
  ids: ReadonlySet<string>,
): Prisma.Decimal {
  return items
    .filter((item) => ids.has(item.id) && isEur(item) && !isCreditItem(item))
    .reduce((sum, item) => sum.plus(item.outstanding), new Prisma.Decimal(0));
}

/** Customer credit rows (paid beyond gross minus credit notes) are never open items. */
export const isCreditItem = (
  item: Pick<OpenBalance, 'signedBalance'>,
): boolean => item.signedBalance.lt(0);

function emptyBuckets(): Record<ReceivableBucket, Prisma.Decimal> {
  return Object.fromEntries(
    RECEIVABLE_BUCKETS.map((bucket) => [bucket, new Prisma.Decimal(0)]),
  ) as Record<ReceivableBucket, Prisma.Decimal>;
}

function addEurItem(
  aggregate: CustomerAggregate,
  item: OpenBalance,
  today: string,
): void {
  aggregate.openTotal = aggregate.openTotal.plus(item.outstanding);
  if (item.dueDay < today) {
    aggregate.overdueTotal = aggregate.overdueTotal.plus(item.outstanding);
  }
  if (
    item.outstanding.gt(0) &&
    (!aggregate.oldestDueDay || item.dueDay < aggregate.oldestDueDay)
  ) {
    aggregate.oldestDueDay = item.dueDay;
  }
  aggregate.invoiceCount += 1;
  aggregate.buckets[item.bucket] = aggregate.buckets[item.bucket].plus(
    item.outstanding,
  );
}

/** Customer aggregate over the open items. EUR only in the sums; other currencies are counted apart. */
export function aggregateByCustomer(
  items: readonly OpenBalance[],
  today: string,
): CustomerAggregate[] {
  const byCustomer = new Map<string, CustomerAggregate>();
  for (const item of items) {
    if (isCreditItem(item)) continue;
    let aggregate = byCustomer.get(item.customerId);
    if (!aggregate) {
      aggregate = {
        id: item.customerId,
        openTotal: new Prisma.Decimal(0),
        overdueTotal: new Prisma.Decimal(0),
        oldestDueDay: null,
        invoiceCount: 0,
        nonEurInvoiceCount: 0,
        buckets: emptyBuckets(),
      };
      byCustomer.set(item.customerId, aggregate);
    }
    if (isEur(item)) {
      addEurItem(aggregate, item, today);
    } else {
      aggregate.nonEurInvoiceCount += 1;
    }
  }
  return [...byCustomer.values()];
}

/**
 * EUR count and outstanding per aging bucket, plus the number of non-EUR items. Credit rows are left out of the
 * open figures and summed apart (EUR only).
 */
export function summarizeBuckets(items: readonly OpenBalance[]): {
  buckets: BucketSummary[];
  nonEurInvoiceCount: number;
  creditTotal: Prisma.Decimal;
  creditInvoiceCount: number;
} {
  const buckets = new Map<ReceivableBucket, BucketSummary>(
    RECEIVABLE_BUCKETS.map((bucket) => [
      bucket,
      { bucket, invoiceCount: 0, outstanding: new Prisma.Decimal(0) },
    ]),
  );
  let nonEurInvoiceCount = 0;
  let creditTotal = new Prisma.Decimal(0);
  let creditInvoiceCount = 0;
  for (const item of items) {
    if (isCreditItem(item)) {
      if (isEur(item)) {
        creditTotal = creditTotal.plus(item.signedBalance.negated());
        creditInvoiceCount += 1;
      } else {
        nonEurInvoiceCount += 1;
      }
      continue;
    }
    if (!isEur(item)) {
      nonEurInvoiceCount += 1;
      continue;
    }
    const summary = buckets.get(item.bucket)!;
    summary.invoiceCount += 1;
    summary.outstanding = summary.outstanding.plus(item.outstanding);
  }
  return {
    buckets: [...buckets.values()],
    nonEurInvoiceCount,
    creditTotal,
    creditInvoiceCount,
  };
}
