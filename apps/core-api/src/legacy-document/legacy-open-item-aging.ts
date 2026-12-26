import { Prisma } from '@prisma/client';
import {
  bucketDueDayRange,
  type ReceivableBucket,
} from '../finance/receivables/receivables-bucket.js';
import { formatMoneyFromCents } from '../import/migration-money.util.js';
import {
  overdueCentsOf,
  type LegacyOpenItemRow,
} from './legacy-open-item.view.js';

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

/**
 * Receivable without any date that could make it overdue: neither a due date nor an open instalment.
 * Credits and payments (negative balance) and settled items do not count.
 */
export const LEGACY_OPEN_ITEM_NO_DUE_DATE_WHERE = {
  remaining_amount: { gt: new Prisma.Decimal(0) },
  due_date: null,
  instalment_due_date: null,
} satisfies Prisma.LegacyDocumentWhereInput;

type ReadOverdue = (
  where: Prisma.LegacyDocumentWhereInput,
) => Promise<Pick<LegacyOpenItemRow, 'remaining_amount' | 'payload_json'>[]>;

/**
 * Overdue amount and item count per age group, so the groups add up to the list's overdue sum: an
 * instalment item counts its past instalments only, and its earliest open one decides the group.
 * `base` carries tenant, snapshot, customer and search; the overdue switch and the chosen group do
 * not narrow the figures.
 */
export async function legacyOpenItemAging(
  read: ReadOverdue,
  base: Prisma.LegacyDocumentWhereInput,
  today: string,
) {
  const groups = await Promise.all(
    LEGACY_OPEN_ITEM_AGE_BUCKETS.map((bucket) =>
      read({ ...base, ...legacyOpenItemOverdueWhere(today, bucket) }),
    ),
  );
  return {
    buckets: LEGACY_OPEN_ITEM_AGE_BUCKETS.map((bucket, index) => ({
      bucket,
      count: groups[index].length,
      overdue_amount: formatMoneyFromCents(
        groups[index].reduce(
          (total, row) => total + overdueCentsOf(row, today),
          0n,
        ),
      ),
    })),
  };
}
