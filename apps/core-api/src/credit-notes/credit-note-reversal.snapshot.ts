import { Prisma } from '@prisma/client';
import type { CreditNoteSnapshotV2 } from './credit-note-snapshot.js';

export const CREDIT_NOTE_REVERSAL_TITLE = 'Storno der Gutschrift';

export type ReversedCreditNoteReference = { number: string; date: string };

export type CreditNoteReversalSnapshot = Omit<
  CreditNoteSnapshotV2,
  'credit_title' | 'e_invoice'
> & {
  credit_title: typeof CREDIT_NOTE_REVERSAL_TITLE;
  reversed_credit_note: ReversedCreditNoteReference;
};

/** Same amount with the opposite sign; zero stays unsigned. */
function negate(value: string, decimals = 2): string {
  const amount = new Prisma.Decimal(value);
  return (amount.isZero() ? amount : amount.neg()).toFixed(decimals);
}

/**
 * Frozen content of the "Storno der Gutschrift": the credit note with every quantity and amount
 * reversed, the same tax rates and recipient, and a reference to the credit note and its invoice.
 */
export function buildCreditNoteReversalSnapshot(input: {
  creditSnapshot: CreditNoteSnapshotV2;
  creditNumber: string;
  reversalDate: string;
  committedAt: Date;
}): CreditNoteReversalSnapshot {
  // The counter document is not issued as an e-invoice, so it must not claim to be one.
  const source = { ...input.creditSnapshot };
  delete source.e_invoice;
  return {
    ...source,
    credit_title: CREDIT_NOTE_REVERSAL_TITLE,
    reversed_credit_note: { number: input.creditNumber, date: source.date },
    date: input.reversalDate,
    due_date: input.reversalDate,
    snapshot_created_at: input.committedAt.toISOString(),
    items: source.items.map((item) => ({
      ...item,
      quantity: negate(item.quantity, 3),
      net: negate(item.net),
      tax: negate(item.tax),
      gross: negate(item.gross),
    })),
    ...(source.tax_breakdown
      ? {
          tax_breakdown: source.tax_breakdown.map((bucket) => ({
            ...bucket,
            net: negate(bucket.net),
            tax: negate(bucket.tax),
            gross: negate(bucket.gross),
          })),
        }
      : {}),
    // AUT-2947: the margin VAT the note took back is charged again.
    ...(source.margin
      ? {
          margin: {
            ...source.margin,
            margin_tax: negate(source.margin.margin_tax),
          },
        }
      : {}),
    total_net: negate(source.total_net),
    total_tax: negate(source.total_tax),
    total_gross: negate(source.total_gross),
    ...(source.rounding_amount
      ? { rounding_amount: negate(source.rounding_amount) }
      : {}),
  };
}
