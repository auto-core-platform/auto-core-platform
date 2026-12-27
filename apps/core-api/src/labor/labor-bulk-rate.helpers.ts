import { Prisma } from '@prisma/client';

export const LABOR_BULK_RATE_MODES = ['SET', 'PERCENT', 'AMOUNT'] as const;
export type LaborBulkRateMode = (typeof LABOR_BULK_RATE_MODES)[number];

export interface RateHolder {
  id: string;
  rate: Prisma.Decimal;
}

export interface BulkRateChange {
  mode?: LaborBulkRateMode;
  hourlyRate?: number;
  percent?: number;
  amount?: number;
}

export interface BulkRateGroup {
  oldRate: number;
  newRate: number;
  operationCount: number;
  categoryCount: number;
  selected: boolean;
}

export function nextRate(
  old: Prisma.Decimal,
  change: BulkRateChange,
): Prisma.Decimal {
  if (change.mode === 'PERCENT') {
    return old
      .mul(100 + (change.percent ?? 0))
      .div(100)
      .toDecimalPlaces(2);
  }
  if (change.mode === 'AMOUNT') return old.add(change.amount ?? 0);
  return new Prisma.Decimal(change.hourlyRate ?? 0);
}

/** The most frequent rate, the lower one on a tie: "the standard rate". */
export function standardRateOf(holders: RateHolder[]): number | null {
  const counts = new Map<number, number>();
  for (const { rate } of holders) {
    counts.set(rate.toNumber(), (counts.get(rate.toNumber()) ?? 0) + 1);
  }
  const [best] = [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  return best ? best[0] : null;
}

/**
 * Groups operations and categories by their current rate. Without `includeRates` only the
 * standard rate is selected, so special rates stay untouched.
 */
export function planBulkRate(
  operations: RateHolder[],
  categories: RateHolder[],
  change: BulkRateChange,
  includeRates?: number[],
) {
  const standardRate = standardRateOf(
    operations.length > 0 ? operations : categories,
  );
  const included = new Set(
    includeRates ?? (standardRate === null ? [] : [standardRate]),
  );
  const rates = new Set(
    [...operations, ...categories].map(({ rate }) => rate.toNumber()),
  );
  const atRate = (holders: RateHolder[], rate: number) =>
    holders.filter((holder) => holder.rate.toNumber() === rate);
  const groups: BulkRateGroup[] = [...rates]
    .sort((a, b) => a - b)
    .map((oldRate) => ({
      oldRate,
      newRate: nextRate(new Prisma.Decimal(oldRate), change).toNumber(),
      operationCount: atRate(operations, oldRate).length,
      categoryCount: atRate(categories, oldRate).length,
      selected: included.has(oldRate),
    }));
  // Every ticked row, also an unchanged one: planning it again withdraws its earlier plan.
  const selectedIds = (holders: RateHolder[]) =>
    holders
      .filter((holder) => included.has(holder.rate.toNumber()))
      .map((holder) => holder.id);
  const changed = (holders: RateHolder[]) =>
    groups
      .filter((group) => group.selected && group.newRate !== group.oldRate)
      .flatMap((group) =>
        atRate(holders, group.oldRate).map((holder) => ({
          id: holder.id,
          rate: new Prisma.Decimal(group.newRate),
        })),
      );
  return {
    standardRate,
    groups,
    operations: changed(operations),
    categories: changed(categories),
    selectedOperationIds: selectedIds(operations),
    selectedCategoryIds: selectedIds(categories),
  };
}
