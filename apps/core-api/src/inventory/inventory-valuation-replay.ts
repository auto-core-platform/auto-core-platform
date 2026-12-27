import type { Prisma, TransactionType } from '@prisma/client';
import type { ValuationBookingInput } from './inventory-valuation.math.js';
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
