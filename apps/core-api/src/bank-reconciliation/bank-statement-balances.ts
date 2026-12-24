import { Prisma } from '@prisma/client';
import type {
  ParsedCamt053Balance,
  ParsedCamt053Statement,
} from './camt053.parser.js';

/** The accounts reconciled here are EUR accounts; other balances are ignored. */
const BALANCE_CURRENCY = 'EUR';

export type FileBalances = {
  opening: string | null;
  closing: string | null;
  /** Closing minus (opening plus bookings); null when it cannot be checked. */
  difference: string | null;
};

function eurAmount(balance: ParsedCamt053Balance | null): string | null {
  return balance?.currency === BALANCE_CURRENCY ? balance.amount : null;
}

/**
 * Balances of one file (AUT-2926): the first statement's opening and the last
 * one's closing, so several statements or pages in a file are one stretch. A
 * file that is only part of a paginated statement has no difference to check.
 */
export function fileBalances(
  statements: ParsedCamt053Statement[],
): FileBalances {
  // Without FrToDt the earliest booking day orders the statements.
  const start = (s: ParsedCamt053Statement): string =>
    s.periodFrom ?? s.entries.map((e) => e.bookingDate).sort()[0] ?? '';
  const ordered = [...statements].sort((a, b) =>
    start(a).localeCompare(start(b)),
  );
  const pages = ordered.flatMap((s) => (s.page ? [s.page] : []));
  const hasStart = pages.length === 0 || pages.some((p) => p.isFirst);
  const hasEnd = pages.length === 0 || pages.some((p) => p.isLast);
  const opening = hasStart
    ? eurAmount(ordered[0]?.openingBalance ?? null)
    : null;
  const closing = hasEnd
    ? eurAmount(ordered[ordered.length - 1]?.closingBalance ?? null)
    : null;
  const entries = ordered.flatMap((s) => s.entries);
  if (
    opening === null ||
    closing === null ||
    entries.some((e) => e.currency !== BALANCE_CURRENCY)
  ) {
    return { opening, closing, difference: null };
  }
  const expected = entries.reduce(
    (sum, e) => (e.isCredit ? sum.plus(e.amount) : sum.minus(e.amount)),
    new Prisma.Decimal(opening),
  );
  return {
    opening,
    closing,
    difference: new Prisma.Decimal(closing).minus(expected).toFixed(2),
  };
}

export type BalancePeriod = {
  id: string;
  booking_from: Date | null;
  booking_to: Date | null;
  opening_balance: Prisma.Decimal | null;
  closing_balance: Prisma.Decimal | null;
};

/**
 * Opening balance minus the previous statement's closing balance when they do
 * not match (a statement is missing), else null. Nothing is missing when
 * another import already covers the days before the start. The previous
 * statement is the one that ends latest before this one starts. An import
 * ending on the start day can precede it or be part of it, so its closing
 * balance is accepted but never reported. `others` are imports of the same
 * account.
 */
export function balanceBreak(
  item: BalancePeriod,
  others: BalancePeriod[],
): string | null {
  const { booking_from: from, opening_balance: opening } = item;
  if (!from || !opening) return null;
  const rest = others.filter((o) => o.id !== item.id && o.booking_to !== null);
  const covered = rest.some(
    (o) => o.booking_from! < from && o.booking_to! >= from,
  );
  const continuesSameDay = rest.some(
    (o) =>
      o.booking_to!.getTime() === from.getTime() &&
      o.closing_balance?.equals(opening),
  );
  if (covered || continuesSameDay) return null;
  const earlier = rest.filter((o) => o.booking_to! < from);
  const latest = Math.max(...earlier.map((o) => o.booking_to!.getTime()));
  const closings = earlier
    .filter((o) => o.booking_to!.getTime() === latest)
    .flatMap((o) => (o.closing_balance ? [o.closing_balance] : []));
  if (closings.length === 0 || closings.some((c) => c.equals(opening))) {
    return null;
  }
  return opening.minus(closings[0]).toFixed(2);
}
