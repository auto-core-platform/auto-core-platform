import { Prisma } from '@prisma/client';

import Decimal = Prisma.Decimal;

export interface CountPostingLineInput {
  lineId: string;
  itemId: string;
  locationId: string;
  sku: string;
  locationCode: string;
  /** Quantity of the latest entry. */
  countedQty: Decimal;
  /** Ledger sum for the item/bin up to the latest entry's ledger position. */
  onHandAtCount: Decimal;
  currentOnHand: Decimal;
  currentReserved: Decimal;
}

export interface CountPostingRow {
  lineId: string;
  itemId: string;
  locationId: string;
  difference: Decimal;
}

export interface CountPostingBlockedLine {
  lineId: string;
  sku: string;
  locationCode: string;
}

export interface CountPostingPlan {
  rows: CountPostingRow[];
  blocked: CountPostingBlockedLine[];
}

/**
 * Difference = counted − on-hand at the entry's ledger position, so moves
 * after the count entry stay in the books. A line whose result would fall
 * below reserved (which also covers below zero) blocks the whole posting.
 */
export function planInventoryCountPosting(
  lines: readonly CountPostingLineInput[],
): CountPostingPlan {
  const rows: CountPostingRow[] = [];
  const blocked: CountPostingBlockedLine[] = [];
  for (const line of lines) {
    const difference = line.countedQty.sub(line.onHandAtCount);
    if (difference.isZero()) {
      continue;
    }
    if (line.currentOnHand.add(difference).lt(line.currentReserved)) {
      blocked.push({
        lineId: line.lineId,
        sku: line.sku,
        locationCode: line.locationCode,
      });
      continue;
    }
    rows.push({
      lineId: line.lineId,
      itemId: line.itemId,
      locationId: line.locationId,
      difference,
    });
  }
  return { rows, blocked };
}

/** On-hand at a ledger position: current on-hand minus the moves booked after it. */
export function onHandAtLedgerSeq(
  currentOnHand: Decimal,
  moves: readonly { seq: bigint; quantity: Decimal }[],
  seq: bigint,
): Decimal {
  return moves
    .filter((move) => move.seq > seq)
    .reduce((onHand, move) => onHand.sub(move.quantity), currentOnHand);
}
