import { Prisma } from '@prisma/client';
import {
  bucketDueDayRange,
  type ReceivableBucket,
} from '../finance/receivables/receivables-bucket.js';
import { sumToMoney } from './legacy-open-item.view.js';

/** Age groups of overdue items; the same day bounds as the receivables buckets. */
export const LEGACY_OPEN_ITEM_AGE_BUCKETS = [
  'DAYS_1_30',
  'DAYS_31_60',
  'DAYS_61_90',
  'DAYS_91_PLUS',
] as const satisfies readonly ReceivableBucket[];

export type LegacyOpenItemAgeBucket =
  (typeof LEGACY_OPEN_ITEM_AGE_BUCKETS)[number];

const utcDay = (day: string): Date => new Date(`${day}T00:00:00.000Z`);

/**
 * Receivable whose earliest open instalment, else its due date, lies before today, optionally
 * narrowed to one age group.
 */
export function legacyOpenItemOverdueWhere(
  today: string,
  bucket?: LegacyOpenItemAgeBucket,
): Prisma.LegacyDocumentWhereInput {
  const range = bucket ? bucketDueDayRange(bucket, today) : null;
  const due: Prisma.DateTimeFilter = range
    ? {
        ...(range.from ? { gte: utcDay(range.from) } : {}),
        ...(range.to ? { lte: utcDay(range.to) } : {}),
      }
    : { lt: utcDay(today) };
  return {
    remaining_amount: { gt: new Prisma.Decimal(0) },
    AND: [
      {
        OR: [
          { instalment_due_date: due },
          { instalment_due_date: null, due_date: due },
        ],
      },
    ],
  };
}

type Aggregate = (where: Prisma.LegacyDocumentWhereInput) => Promise<{
  _sum: { remaining_amount: Prisma.Decimal | null };
  _count: { _all: number };
}>;

/**
 * Sum and count per age group plus the whole overdue sum. `base` carries tenant, snapshot, customer
 * and search; the overdue switch and the chosen group do not narrow the figures.
 */
export async function legacyOpenItemAging(
  aggregate: Aggregate,
  base: Prisma.LegacyDocumentWhereInput,
  today: string,
) {
  const [overdue, ...groups] = await Promise.all(
    [undefined, ...LEGACY_OPEN_ITEM_AGE_BUCKETS].map((bucket) =>
      aggregate({ ...base, ...legacyOpenItemOverdueWhere(today, bucket) }),
    ),
  );
  return {
    overdue_amount: sumToMoney(overdue._sum.remaining_amount),
    buckets: LEGACY_OPEN_ITEM_AGE_BUCKETS.map((bucket, index) => ({
      bucket,
      count: groups[index]._count._all,
      remaining_amount: sumToMoney(groups[index]._sum.remaining_amount),
    })),
  };
}
