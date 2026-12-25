import { Prisma, TransactionType } from '@prisma/client';
import {
  stateKey,
  stockOpeningReference,
} from './stock-opening-import.logic.js';

import Decimal = Prisma.Decimal;

const REFERENCE_PREFIX = stockOpeningReference('');

export type LedgerPosting = {
  id: string;
  item_id: string;
  location_id: string;
  type: TransactionType;
  reference_id: string | null;
  quantity: { toString(): string };
  seq: bigint;
  reversal_of_transaction_id: string | null;
  movement_group_id: string | null;
};

export const LEDGER_POSTING_SELECT = {
  id: true,
  item_id: true,
  location_id: true,
  type: true,
  reference_id: true,
  quantity: true,
  seq: true,
  reversal_of_transaction_id: true,
  movement_group_id: true,
} as const;

/** Openings of other cutover dates that are still in stock, at one point of the ledger. */
type OpenOpenings = {
  byDate: Map<string, Prisma.Decimal>;
  /** Stock corrections booked since the first of these openings. */
  corrections: Prisma.Decimal;
  /** The postings counted in `corrections`: reversing one of them reopens the openings. */
  correctionIds: Set<string>;
};

type Walk = {
  onHand: Prisma.Decimal;
  open: OpenOpenings;
  closed: OpenOpenings[];
};

function noOpenings(): OpenOpenings {
  return {
    byDate: new Map(),
    corrections: new Decimal(0),
    correctionIds: new Set(),
  };
}

function otherDateOf(
  posting: LedgerPosting,
  cutoverDate: string,
): string | null {
  const reference = posting.reference_id ?? '';
  const isOther =
    posting.type === TransactionType.INITIAL_BALANCE &&
    reference.startsWith(REFERENCE_PREFIX) &&
    reference !== stockOpeningReference(cutoverDate);
  return isOther ? reference.slice(REFERENCE_PREFIX.length) : null;
}

/** A reversed balancing correction brings back the openings it had settled. */
function reopen(walk: Walk, posting: LedgerPosting): void {
  const reversed = posting.reversal_of_transaction_id;
  if (reversed === null || !new Decimal(posting.quantity.toString()).gt(0)) {
    return;
  }
  const index = walk.closed.findIndex((c) => c.correctionIds.has(reversed));
  if (index < 0) {
    return;
  }
  const [settled] = walk.closed.splice(index, 1);
  for (const [date, quantity] of settled.byDate) {
    walk.open.byDate.set(date, quantity.plus(walk.open.byDate.get(date) ?? 0));
  }
  walk.open.corrections = walk.open.corrections.plus(settled.corrections);
  settled.correctionIds.forEach((id) => walk.open.correctionIds.add(id));
}

function book(walk: Walk, posting: LedgerPosting, cutoverDate: string): void {
  const quantity = new Decimal(posting.quantity.toString());
  walk.onHand = walk.onHand.plus(quantity);
  reopen(walk, posting);
  const { open } = walk;
  const date = otherDateOf(posting, cutoverDate);
  if (date !== null) {
    open.byDate.set(date, quantity.plus(open.byDate.get(date) ?? 0));
  } else if (
    posting.type === TransactionType.ADJUSTMENT &&
    open.byDate.size > 0
  ) {
    open.corrections = open.corrections.plus(quantity);
    open.correctionIds.add(posting.id);
  }
}

/**
 * Closes the open openings for good once nothing is left at the location, or once their own
 * counter entries and the stock corrections cancel them. Later bookings do not reopen them.
 */
function settle(walk: Walk): void {
  const { byDate, corrections } = walk.open;
  if (byDate.size === 0) {
    return;
  }
  const remaining = Decimal.sum(0, ...byDate.values()).plus(corrections);
  if (walk.onHand.lte(0) || remaining.lte(0)) {
    walk.closed.push(walk.open);
    walk.open = noOpenings();
  }
}

/** The date of an opening that is still in stock after all postings of one (part, location). */
function openDate(
  postings: LedgerPosting[],
  cutoverDate: string,
): string | null {
  const ordered = [...postings].sort((a, b) => Number(a.seq - b.seq));
  const walk: Walk = {
    onHand: new Decimal(0),
    open: noOpenings(),
    closed: [],
  };
  ordered.forEach((posting, index) => {
    book(walk, posting, cutoverDate);
    // Bookings of one movement group (a revaluation) only count together.
    const group = posting.movement_group_id;
    if (group === null || ordered[index + 1]?.movement_group_id !== group) {
      settle(walk);
    }
  });
  const open = [...walk.open.byDate].find(([, quantity]) => quantity.gt(0));
  return open?.[0] ?? null;
}

/** Per (part, location): the other cutover date whose opening is still in stock. */
export function findOtherOpeningDates(
  postings: LedgerPosting[],
  cutoverDate: string,
): Map<string, string> {
  const byKey = new Map<string, LedgerPosting[]>();
  for (const posting of postings) {
    const key = stateKey(posting.item_id, posting.location_id);
    byKey.set(key, [...(byKey.get(key) ?? []), posting]);
  }
  const dates = new Map<string, string>();
  for (const [key, list] of byKey) {
    const date = openDate(list, cutoverDate);
    if (date !== null) {
      dates.set(key, date);
    }
  }
  return dates;
}
