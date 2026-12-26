import { Prisma } from '@prisma/client';
import { B2B_FLAT_FEE_AMOUNT } from '../dunning.constants.js';

/** Level settings the proposal needs (subset of `DunningLevel`). */
export type ProposalLevelConfig = {
  level: number;
  days_after_due: number;
  min_amount: Prisma.Decimal;
  fee_amount_private: Prisma.Decimal | null;
  postage_amount_private: Prisma.Decimal | null;
  consumer_fee_agb_confirmed: boolean;
};

const ZERO = new Prisma.Decimal(0);

/** Day part (`YYYY-MM-DD`) of a `@db.Date` value. */
export const dateDay = (value: Date): string =>
  value.toISOString().slice(0, 10);

/** Highest level whose threshold is reached on the Vienna day; overdue means at least one full day past due. */
export function reachedLevel(
  levels: readonly ProposalLevelConfig[],
  overdueDays: number,
): ProposalLevelConfig | null {
  if (overdueDays < 1) return null;
  let reached: ProposalLevelConfig | null = null;
  for (const entry of levels) {
    if (
      entry.days_after_due <= overdueDays &&
      (!reached || entry.level > reached.level)
    ) {
      reached = entry;
    }
  }
  return reached;
}

/**
 * The level an invoice is proposed at, or null when it is not due for a further notice.
 * `currentLevel` is the level of the last valid notice (0 = none yet or only the level-0 reminder). Levels are never
 * skipped (AUT-1083): the ceiling is the first reminder above `currentLevel`, however long the invoice is overdue,
 * so a level that was never sent or was cancelled comes first. The level-0 reminder itself is optional.
 */
export function proposedLevel(
  levels: readonly ProposalLevelConfig[],
  overdueDays: number,
  currentLevel: number,
  noticed: boolean = currentLevel > 0,
): ProposalLevelConfig | null {
  const ceiling = Math.min(
    ...levels
      .filter((entry) => entry.level > currentLevel)
      .map((entry) => entry.level),
  );
  const reached = reachedLevel(
    levels.filter((entry) => entry.level <= ceiling),
    overdueDays,
  );
  if (!reached) return null;
  const further =
    reached.level > currentLevel || (reached.level === 0 && !noticed);
  return further ? reached : null;
}

/** A block holds through its `block_until` day; without a date it holds until cleared. */
export function isBlockActive(
  blocked: boolean,
  blockUntil: Date | null,
  today: string,
): boolean {
  if (!blocked) return false;
  return !blockUntil || dateDay(blockUntil) >= today;
}

/** An invoice whose due day lies before its invoice day has no valid payment term. */
export function hasValidDueDay(
  dueDay: string | null,
  invoiceDay: string,
): boolean {
  return dueDay !== null && dueDay >= invoiceDay;
}

/**
 * B2B flat fee (§ 458 UGB): proposed on the first fee-bearing level (>= 1) only, and never again once an
 * earlier fee-bearing notice exists for the invoice (`currentLevel >= 1`). Level 0 is always fee-free.
 */
export function companyPositionFee(input: {
  level: number;
  currentLevel: number;
  flatFeeEnabled: boolean;
}): Prisma.Decimal {
  const bearsFee =
    input.flatFeeEnabled && input.level >= 1 && input.currentLevel < 1;
  return bearsFee ? new Prisma.Decimal(B2B_FLAT_FEE_AMOUNT) : ZERO;
}

/** Private customers: postage, plus a consumer fee only when the AGB confirmation exists. Level 0 is fee-free. */
export function privateNoticeFee(config: ProposalLevelConfig): Prisma.Decimal {
  if (config.level < 1) return ZERO;
  const postage = config.postage_amount_private ?? ZERO;
  const consumerFee = config.consumer_fee_agb_confirmed
    ? (config.fee_amount_private ?? ZERO)
    : ZERO;
  return postage.plus(consumerFee);
}
