import {
  CashBusinessCase,
  CashMovementState,
  CashTenderKind,
  Prisma,
} from '@prisma/client';
import { BOOKED_STATES } from '../movements/cash-balance.js';

/** AUT-4491: what a period adds up to. Pure, so the report and the closing cannot differ. */

const ZERO = new Prisma.Decimal(0);
const UNSIGNED_STATES: CashMovementState[] = [
  CashMovementState.UNSIGNED_TSE_FAILURE,
  CashMovementState.UNSIGNED_REPLAY_PENDING,
];

export type PeriodMovement = {
  signing_state: CashMovementState;
  user_id: string;
  takes_back_closing_id: string | null;
  lines: { business_case: CashBusinessCase; amount: Prisma.Decimal }[];
  tenders: { kind: CashTenderKind; amount: Prisma.Decimal }[];
};

export type ClosingTotals = {
  cash: string;
  card: string;
  businessCases: { businessCase: CashBusinessCase; amount: string }[];
  users: { userId: string; name: string | null; cash: string; card: string }[];
  /** Unsigned: the TSE failed, or Austria signs later. `NOT_REQUIRED` needs no signature. */
  unsignedCount: number;
  movementCount: number;
  cancelledCount: number;
};

function sumOf(rows: { amount: Prisma.Decimal }[]): Prisma.Decimal {
  return rows.reduce((sum, row) => sum.plus(row.amount), ZERO);
}

function tenderSum(
  movements: PeriodMovement[],
  kind: CashTenderKind,
): Prisma.Decimal {
  return sumOf(
    movements.flatMap((movement) =>
      movement.tenders.filter((tender) => tender.kind === kind),
    ),
  );
}

/** `movements` are all of the period; drafts and waiting ones are not counted. */
export function closingTotals(
  movements: PeriodMovement[],
  names: ReadonlyMap<string, string | null>,
): ClosingTotals {
  const booked = movements.filter((movement) =>
    BOOKED_STATES.includes(movement.signing_state),
  );
  const lines = booked.flatMap((movement) => movement.lines);
  const cases = [...new Set(lines.map((line) => line.business_case))].sort();
  const users = [...new Set(booked.map((movement) => movement.user_id))];
  return {
    cash: tenderSum(booked, CashTenderKind.CASH).toFixed(2),
    card: tenderSum(booked, CashTenderKind.CARD).toFixed(2),
    businessCases: cases.map((businessCase) => ({
      businessCase,
      amount: sumOf(
        lines.filter((line) => line.business_case === businessCase),
      ).toFixed(2),
    })),
    users: users.map((userId) => {
      const own = booked.filter((movement) => movement.user_id === userId);
      return {
        userId,
        name: names.get(userId) ?? null,
        cash: tenderSum(own, CashTenderKind.CASH).toFixed(2),
        card: tenderSum(own, CashTenderKind.CARD).toFixed(2),
      };
    }),
    unsignedCount: booked.filter((movement) =>
      UNSIGNED_STATES.includes(movement.signing_state),
    ).length,
    movementCount: booked.length,
    cancelledCount: movements.filter(
      (movement) => movement.signing_state === CashMovementState.CANCELLED,
    ).length,
  };
}

/**
 * What the card terminal of this period should show. A payment kind corrected on an already
 * closed day was on the terminal report of that day, not on this one.
 */
export function terminalExpected(movements: PeriodMovement[]): Prisma.Decimal {
  return tenderSum(
    movements.filter(
      (movement) =>
        movement.takes_back_closing_id === null &&
        BOOKED_STATES.includes(movement.signing_state),
    ),
    CashTenderKind.CARD,
  );
}

/**
 * How much of the count difference of a closed day a corrected payment kind takes back.
 * `remaining`: that difference plus what was taken back before. `cashShift`: what the correction
 * does to the till. Only a shift in the same direction as the difference explains it.
 */
export function takenBack(
  remaining: Prisma.Decimal,
  cashShift: Prisma.Decimal,
): Prisma.Decimal {
  if (
    remaining.isZero() ||
    cashShift.isZero() ||
    remaining.isNegative() !== cashShift.isNegative()
  ) {
    return ZERO;
  }
  const size = Prisma.Decimal.min(remaining.abs(), cashShift.abs());
  return remaining.isNegative() ? size : size.negated();
}
