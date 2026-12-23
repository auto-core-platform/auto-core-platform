import { Prisma } from '@prisma/client';
import { viennaIsoDay } from '../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';

export const SKONTO_DEADLINE_SORT = 'skonto_deadline';

type SortOrder = 'asc' | 'desc';

type SkontoSortBucket = {
  where: Prisma.PurchaseInvoiceWhereInput;
  orderBy: Prisma.PurchaseInvoiceOrderByWithRelationInput[];
};

/**
 * Order of the Skonto deadline sort (AUT-2766): running deadlines, then expired ones, then bills without
 * Skonto. `asc` puts the deadline closest to today first in both dated groups.
 */
export function skontoDeadlineSortBuckets(
  where: Prisma.PurchaseInvoiceWhereInput,
  order: SortOrder,
  now: Date,
): SkontoSortBucket[] {
  const today = new Date(`${viennaIsoDay(now)}T00:00:00.000Z`);
  const reverse: SortOrder = order === 'asc' ? 'desc' : 'asc';
  const bucket = (
    skontoDeadline: Prisma.PurchaseInvoiceWhereInput['skonto_deadline'],
    direction: SortOrder,
  ): SkontoSortBucket => ({
    where: { AND: [where, { skonto_deadline: skontoDeadline }] },
    orderBy: [{ skonto_deadline: direction }, { id: direction }],
  });
  return [
    bucket({ gte: today }, order),
    bucket({ lt: today }, reverse),
    bucket(null, order),
  ];
}

/** One offset page over the buckets laid end to end. */
export async function findAcrossBuckets<Row>(
  buckets: readonly SkontoSortBucket[],
  page: { skip: number; take: number },
  source: {
    count: (where: SkontoSortBucket['where']) => PromiseLike<number>;
    findMany: (
      bucket: SkontoSortBucket,
      skip: number,
      take: number,
    ) => PromiseLike<Row[]>;
  },
): Promise<[Row[], number]> {
  const counts = await Promise.all(
    buckets.map((bucket) => source.count(bucket.where)),
  );
  const rows: Row[] = [];
  let skip = page.skip;
  for (const [index, bucket] of buckets.entries()) {
    const take = page.take - rows.length;
    if (take > 0 && skip < counts[index]) {
      rows.push(...(await source.findMany(bucket, skip, take)));
    }
    skip = Math.max(skip - counts[index], 0);
  }
  return [rows, counts.reduce((sum, count) => sum + count, 0)];
}
