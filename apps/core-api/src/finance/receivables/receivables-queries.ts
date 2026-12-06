import { Prisma } from '@prisma/client';
import {
  RECEIVABLE_BUCKETS,
  type ReceivableBucket,
} from './receivables-bucket.js';
import type { OpenItem } from './receivables-items.js';

export type CustomerAggregate = {
  id: string;
  customerName: string;
  customerType: string;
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

const isEur = (item: OpenItem): boolean => item.currency === 'EUR';

function emptyBuckets(): Record<ReceivableBucket, Prisma.Decimal> {
  return Object.fromEntries(
    RECEIVABLE_BUCKETS.map((bucket) => [bucket, new Prisma.Decimal(0)]),
  ) as Record<ReceivableBucket, Prisma.Decimal>;
}

function addEurItem(
  aggregate: CustomerAggregate,
  item: OpenItem,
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
  items: readonly OpenItem[],
  today: string,
): CustomerAggregate[] {
  const byCustomer = new Map<string, CustomerAggregate>();
  for (const item of items) {
    let aggregate = byCustomer.get(item.customerId);
    if (!aggregate) {
      aggregate = {
        id: item.customerId,
        customerName: item.customerName,
        customerType: item.customerType,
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

/** EUR count and outstanding per aging bucket, plus the number of non-EUR items. */
export function summarizeBuckets(items: readonly OpenItem[]): {
  buckets: BucketSummary[];
  nonEurInvoiceCount: number;
} {
  const buckets = new Map<ReceivableBucket, BucketSummary>(
    RECEIVABLE_BUCKETS.map((bucket) => [
      bucket,
      { bucket, invoiceCount: 0, outstanding: new Prisma.Decimal(0) },
    ]),
  );
  let nonEurInvoiceCount = 0;
  for (const item of items) {
    if (!isEur(item)) {
      nonEurInvoiceCount += 1;
      continue;
    }
    const summary = buckets.get(item.bucket)!;
    summary.invoiceCount += 1;
    summary.outstanding = summary.outstanding.plus(item.outstanding);
  }
  return { buckets: [...buckets.values()], nonEurInvoiceCount };
}
