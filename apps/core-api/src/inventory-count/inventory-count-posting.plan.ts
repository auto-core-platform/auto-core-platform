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
  /** Staged quantity for workshop orders in this bin (staging tote); posting cannot go below reserved + staged. */
  currentStaged?: Decimal;
  /**
   * Another stocktake already booked an INVENTORY_COUNT adjustment on this
   * item/bin after the entry's ledger position (overlapping counts): its number.
   */
  countPostedSinceEntry?: string | null;
  /** Net stock movement between counted_at and entry createdAt. */
  movedBetweenCountAndEntry?: Decimal;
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
  /** Number of the other stocktake that already booked this bin (already-booked lines only). */
  bookedByCountNumber?: string;
}

/** A line whose result would fall below reserved and staged. */
export interface CountPostingReservedLine extends CountPostingBlockedLine {
  itemId: string;
  locationId: string;
  difference: Decimal;
  currentOnHand: Decimal;
  /** Reserved plus staged quantity of the bin. */
  reservedQuantity: Decimal;
}

export interface CountPostingPlan {
  rows: CountPostingRow[];
  blocked: CountPostingReservedLine[];
  /** Lines whose difference would be booked twice: another count posted since the entry. */
  alreadyBooked: CountPostingBlockedLine[];
}

/**
 * Difference = counted − on-hand at the entry's ledger position, so moves
 * after the count entry stay in the books. A line whose result would fall
 * below reserved or staged (which also covers below zero) is left out of the
 * rows (posting refuses unless the user sends it to a recount). The whole
 * posting is blocked by a line another stocktake already posted since the
 * entry (it would book the same difference twice).
 */
export function planInventoryCountPosting(
  lines: readonly CountPostingLineInput[],
): CountPostingPlan {
  const rows: CountPostingRow[] = [];
  const blocked: CountPostingReservedLine[] = [];
  const alreadyBooked: CountPostingBlockedLine[] = [];
  for (const line of lines) {
    if (line.countPostedSinceEntry) {
      alreadyBooked.push({
        lineId: line.lineId,
        sku: line.sku,
        locationCode: line.locationCode,
        bookedByCountNumber: line.countPostedSinceEntry,
      });
      continue;
    }
    const difference = line.countedQty.sub(line.onHandAtCount);
    if (difference.isZero()) {
      continue;
    }
    const minimumStock = line.currentReserved.add(line.currentStaged ?? 0);
    if (line.currentOnHand.add(difference).lt(minimumStock)) {
      blocked.push({
        lineId: line.lineId,
        sku: line.sku,
        locationCode: line.locationCode,
        itemId: line.itemId,
        locationId: line.locationId,
        difference,
        currentOnHand: line.currentOnHand,
        reservedQuantity: minimumStock,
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
  return { rows, blocked, alreadyBooked };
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
