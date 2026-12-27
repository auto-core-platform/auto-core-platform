import type { Prisma, TransactionType } from '@prisma/client';
import {
  applyRevaluation,
  type ValuationBookingInput,
  type ValuationState,
} from './inventory-valuation.math.js';
import { MANUAL_RECEIPT_REVERSAL_REFERENCE } from './manual-receipt-reversal.js';
import { isRevaluationGegenbuchung } from './revalue-unvalued-adjustments.plan.js';

/** What a replay of the ledger needs from one InventoryTransaction row. */
export interface ReplayLedgerRow {
  type: TransactionType;
  quantity: Prisma.Decimal;
  cost_basis: Prisma.Decimal | null;
  note: string | null;
  reference_id: string | null;
  reversal_of_transaction_id: string | null;
}

/** A persisted ledger row as the moving-average step that booked it. */
export function toValuationBooking(
  row: ReplayLedgerRow,
): ValuationBookingInput {
  return {
    type: row.type,
    quantity: row.quantity,
    costBasis: row.cost_basis,
    isReversal: row.reversal_of_transaction_id !== null,
    revaluationGegenbuchung: isRevaluationGegenbuchung(row),
    receiptReversal: row.reference_id === MANUAL_RECEIPT_REVERSAL_REFERENCE,
  };
}

/** A value-only booking of a supplier bill (AUT-3275). */
export interface ReplayRevaluationRow {
  legal_entity_id: string;
  catalog_item_id: string;
  stock_amount: Prisma.Decimal;
  after_booking_seq: bigint | null;
}

/** The order the rows must be in for `createRevaluationReplay`. */
export const REVALUATION_REPLAY_ORDER = [
  { after_booking_seq: 'asc' as const },
  { createdAt: 'asc' as const },
];

/** Puts each value-only booking back at the place in the journal where it was booked. */
export function createRevaluationReplay(
  rows: readonly ReplayRevaluationRow[],
  keyOf: (row: ReplayRevaluationRow) => string,
) {
  const pending = new Map<string, ReplayRevaluationRow[]>();
  for (const row of rows) {
    pending.set(keyOf(row), [...(pending.get(keyOf(row)) ?? []), row]);
  }
  /** Applies what was booked before the journal row `seq`; with `null` everything left. */
  const applyBefore = (
    key: string,
    seq: bigint | null,
    state: ValuationState,
  ): ValuationState => {
    const queue = pending.get(key) ?? [];
    let next = state;
    while (
      queue.length > 0 &&
      (seq === null || (queue[0].after_booking_seq ?? 0n) < seq)
    ) {
      next = applyRevaluation(next, queue.shift()!.stock_amount);
    }
    return next;
  };
  return {
    applyBefore,
    /** What was booked after the last journal row of each pool. */
    applyRemaining(states: Map<string, { state: ValuationState }>): void {
      for (const [key, entry] of states) {
        entry.state = applyBefore(key, null, entry.state);
      }
    },
  };
}

export type RevaluationReplay = ReturnType<typeof createRevaluationReplay>;
