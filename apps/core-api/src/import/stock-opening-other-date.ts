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
  /** Booked back by a credit note, which the ledger records as a receipt. */
  credit_note_return?: boolean;
};

const LEDGER_POSTING_SELECT = {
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

/** The ledger of some (part, location) pairs, with credit note returns marked. */
export async function loadLedgerHistory(
  db: Pick<Prisma.TransactionClient, 'inventoryTransaction' | 'creditNote'>,
  tenantId: string,
  where: Omit<Prisma.InventoryTransactionWhereInput, 'tenant_id'>,
): Promise<LedgerPosting[]> {
  // site-scope-exempt: the callers restrict `where` to the sites of the import
  const postings: LedgerPosting[] = await db.inventoryTransaction.findMany({
    where: { ...where, tenant_id: tenantId },
    select: LEDGER_POSTING_SELECT,
  });
  const receipts = postings.filter(
    (p) => p.type === TransactionType.PURCHASE_RECEIPT && p.reference_id,
  );
  if (receipts.length === 0) {
    return postings;
  }
  const creditNotes = await db.creditNote.findMany({
    where: {
      tenant_id: tenantId,
      credit_number: { in: receipts.map((p) => p.reference_id as string) },
    },
    select: { credit_number: true },
  });
  const numbers = new Set(creditNotes.map((note) => note.credit_number));
  return postings.map((p) =>
    p.type === TransactionType.PURCHASE_RECEIPT &&
    numbers.has(p.reference_id ?? '')
      ? { ...p, credit_note_return: true }
      : p,
  );
}

type Share = { date: string; quantity: Prisma.Decimal };

/** Reads the ledger of one (part, location) in booking order. */
type Walk = {
  onHand: Prisma.Decimal;
  /** Quantity of each other cutover date that is still in stock. */
  open: Map<string, Prisma.Decimal>;
  /** What left the location without a counter entry, so it can still come back. */
  gone: Share[];
  /** What each counted stock correction took from the openings. */
  corrections: Map<string, Share[]>;
  /** Revaluations of corrections that never counted: their new booking does not either. */
  ignoredGroups: Set<string>;
  ownDateBooked: boolean;
};

const ZERO = new Decimal(0);

function add(walk: Walk, date: string, quantity: Prisma.Decimal): void {
  walk.open.set(date, quantity.plus(walk.open.get(date) ?? 0));
}

function totalOpen(walk: Walk): Prisma.Decimal {
  return Decimal.sum(0, ...walk.open.values());
}

/** Takes a correction from the oldest open dates; a positive one adds to the oldest. */
function correct(walk: Walk, posting: LedgerPosting): void {
  let rest = new Decimal(posting.quantity.toString());
  const shares: Share[] = [];
  for (const [date, open] of walk.open) {
    if (open.lte(0) || rest.isZero()) {
      continue;
    }
    const quantity = Decimal.max(rest, open.neg());
    shares.push({ date, quantity });
    add(walk, date, quantity);
    rest = rest.minus(quantity);
  }
  walk.corrections.set(posting.id, shares);
}

/** Reversing a counted correction gives back exactly what it took. */
function undoCorrection(walk: Walk, shares: Share[]): void {
  for (const { date, quantity } of shares) {
    add(walk, date, quantity.neg());
  }
}

/** Stock that left earlier and is back: transfers, reversed issues, credit note and counter returns. */
function isReturn(posting: LedgerPosting): boolean {
  return (
    posting.type === TransactionType.TRANSFER_IN ||
    posting.credit_note_return === true ||
    ((posting.type === TransactionType.SALE_ISSUE ||
      posting.type === TransactionType.WORKSHOP_CONSUMPTION) &&
      new Decimal(posting.quantity.toString()).gt(0)) ||
    (posting.reversal_of_transaction_id !== null &&
      posting.type !== TransactionType.ADJUSTMENT)
  );
}

function takeBack(walk: Walk, returned: Prisma.Decimal): void {
  let rest = returned;
  while (rest.gt(0) && walk.gone.length > 0) {
    const share = walk.gone[walk.gone.length - 1];
    const quantity = Decimal.min(rest, share.quantity);
    add(walk, share.date, quantity);
    share.quantity = share.quantity.minus(quantity);
    rest = rest.minus(quantity);
    if (share.quantity.isZero()) {
      walk.gone.pop();
    }
  }
}

/**
 * Reversing a correction that was never counted (older than the opening, or booked after it
 * was settled) cancels other stock, so it leaves the openings alone.
 */
function isUncountedRevision(walk: Walk, posting: LedgerPosting): boolean {
  const group = posting.movement_group_id;
  if (posting.reversal_of_transaction_id === null) {
    return group !== null && walk.ignoredGroups.has(group);
  }
  if (group !== null) {
    walk.ignoredGroups.add(group);
  }
  return true;
}

function countsAgainstOpenings(walk: Walk, posting: LedgerPosting): boolean {
  return (
    posting.type === TransactionType.ADJUSTMENT &&
    !isUncountedRevision(walk, posting) &&
    totalOpen(walk).gt(0)
  );
}

function otherDateOf(posting: LedgerPosting): string | null {
  const reference = posting.reference_id ?? '';
  return posting.type === TransactionType.INITIAL_BALANCE &&
    reference.startsWith(REFERENCE_PREFIX)
    ? reference.slice(REFERENCE_PREFIX.length)
    : null;
}

function book(walk: Walk, posting: LedgerPosting, cutoverDate: string): void {
  const quantity = new Decimal(posting.quantity.toString());
  walk.onHand = walk.onHand.plus(quantity);
  const date = otherDateOf(posting);
  const reversed = walk.corrections.get(
    posting.reversal_of_transaction_id ?? '',
  );
  if (date === cutoverDate) {
    walk.ownDateBooked = true;
  } else if (date !== null) {
    add(walk, date, quantity);
  } else if (reversed) {
    undoCorrection(walk, reversed);
  } else if (isReturn(posting)) {
    // A return after the row's own opening belongs to the new go-live.
    takeBack(walk, walk.ownDateBooked ? ZERO : quantity);
  } else if (countsAgainstOpenings(walk, posting)) {
    correct(walk, posting);
  }
}

/**
 * Settles the open openings once nothing is left at the location, or once their counter
 * entries and the stock corrections cancel them. A later correction does not reopen them.
 */
function settle(walk: Walk): void {
  const total = totalOpen(walk);
  if (walk.onHand.gt(0) && total.gt(0)) {
    return;
  }
  if (total.gt(0)) {
    for (const [date, quantity] of walk.open) {
      if (quantity.gt(0)) {
        walk.gone.push({ date, quantity });
      }
    }
  }
  walk.open.clear();
}

/** For each posting: whether the revaluations of corrections started so far are complete. */
function completeSteps(ordered: LedgerPosting[]): boolean[] {
  const groupOf = (posting: LedgerPosting) =>
    posting.type === TransactionType.ADJUSTMENT
      ? posting.movement_group_id
      : null;
  const last = new Map(ordered.map((p, index) => [groupOf(p), index]));
  let pendingUntil = 0;
  return ordered.map((posting, index) => {
    const group = groupOf(posting);
    if (group !== null) {
      pendingUntil = Math.max(pendingUntil, last.get(group) ?? index);
    }
    return index >= pendingUntil;
  });
}

/** The date of an opening that is still in stock after all postings of one (part, location). */
function openDate(
  postings: LedgerPosting[],
  cutoverDate: string,
): string | null {
  const ordered = [...postings].sort((a, b) => Number(a.seq - b.seq));
  const complete = completeSteps(ordered);
  const walk: Walk = {
    onHand: ZERO,
    open: new Map(),
    gone: [],
    corrections: new Map(),
    ignoredGroups: new Set(),
    ownDateBooked: false,
  };
  ordered.forEach((posting, index) => {
    book(walk, posting, cutoverDate);
    if (complete[index]) {
      settle(walk);
    }
  });
  const open = [...walk.open].find(([, quantity]) => quantity.gt(0));
  return open?.[0] ?? null;
}

/** Per (part, location): the other cutover date whose opening is still in stock. */
export function findOtherOpeningDates(
  postings: LedgerPosting[],
  cutoverDate: string,
): Map<string, string> {
  const byKey = new Map<string, LedgerPosting[]>();
  const opened = new Set<string>();
  for (const posting of postings) {
    const key = stateKey(posting.item_id, posting.location_id);
    const list = byKey.get(key);
    if (list) {
      list.push(posting);
    } else {
      byKey.set(key, [posting]);
    }
    const date = otherDateOf(posting);
    if (date !== null && date !== cutoverDate) {
      opened.add(key);
    }
  }
  const dates = new Map<string, string>();
  for (const key of opened) {
    const date = openDate(byKey.get(key) ?? [], cutoverDate);
    if (date !== null) {
      dates.set(key, date);
    }
  }
  return dates;
}
