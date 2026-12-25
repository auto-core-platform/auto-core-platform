import { Prisma, TransactionType } from '@prisma/client';
import {
  stateKey,
  stockOpeningReference,
} from './stock-opening-import.logic.js';

import Decimal = Prisma.Decimal;

const REFERENCE_PREFIX = stockOpeningReference('');

export type OtherDatePosting = {
  item_id: string;
  location_id: string;
  type: TransactionType;
  reference_id: string | null;
  quantity: { toString(): string };
  seq: bigint;
};

/** Openings of every other cutover date, and the corrections that can balance them. */
export function otherDateLedgerFilter(
  cutoverDate: string,
): Prisma.InventoryTransactionWhereInput[] {
  return [
    {
      type: TransactionType.INITIAL_BALANCE,
      reference_id: {
        startsWith: REFERENCE_PREFIX,
        not: stockOpeningReference(cutoverDate),
      },
    },
    { type: TransactionType.ADJUSTMENT },
  ];
}

export const OTHER_DATE_POSTING_SELECT = {
  item_id: true,
  location_id: true,
  type: true,
  reference_id: true,
  quantity: true,
  seq: true,
} as const;

/** Opening quantity per cutover date, and the stock corrections booked after the first opening. */
function sumByDate(postings: OtherDatePosting[]) {
  const byDate = new Map<string, Prisma.Decimal>();
  let corrections = new Decimal(0);
  for (const posting of [...postings].sort((a, b) => Number(a.seq - b.seq))) {
    const quantity = new Decimal(posting.quantity.toString());
    if (posting.type === TransactionType.INITIAL_BALANCE) {
      const date = (posting.reference_id ?? '').slice(REFERENCE_PREFIX.length);
      byDate.set(date, quantity.plus(byDate.get(date) ?? 0));
    } else if (byDate.size > 0) {
      corrections = corrections.plus(quantity);
    }
  }
  return { byDate, corrections };
}

/**
 * The date of an opening that is still in stock, or null when the openings are balanced:
 * by their own counter entries, or by stock corrections booked after them.
 */
function unbalancedDate(postings: OtherDatePosting[]): string | null {
  const { byDate, corrections } = sumByDate(postings);
  const openings = Decimal.sum(0, ...byDate.values());
  if (openings.lte(0) || openings.plus(corrections).lte(0)) {
    return null;
  }
  return [...byDate].find(([, quantity]) => quantity.gt(0))?.[0] ?? null;
}

/** Per (part, location): the other cutover date whose opening is not balanced. */
export function findOtherOpeningDates(
  postings: OtherDatePosting[],
): Map<string, string> {
  const byKey = new Map<string, OtherDatePosting[]>();
  for (const posting of postings) {
    const key = stateKey(posting.item_id, posting.location_id);
    byKey.set(key, [...(byKey.get(key) ?? []), posting]);
  }
  const dates = new Map<string, string>();
  for (const [key, list] of byKey) {
    const date = unbalancedDate(list);
    if (date !== null) {
      dates.set(key, date);
    }
  }
  return dates;
}
