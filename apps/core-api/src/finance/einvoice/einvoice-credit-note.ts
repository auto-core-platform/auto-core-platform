/**
 * Projects a credit note onto the public facts of a 381 e-invoice (ADR-0054 §5). Amounts stay as
 * positive as the credit note froze them; the type code carries the credit polarity. Core allocates
 * the credited shares of the original, so here they are only checked to add up.
 */
import { Prisma } from '@prisma/client';
import { EInvoiceMappingError } from './einvoice-mapping.error.js';
import {
  assertComplete,
  assertTaxCase,
  buyerParty,
  type EInvoiceDocument,
  type EInvoiceSnapshot,
  type EInvoiceStandardInvoiceInput,
  mismatch,
  projectDocument,
} from './einvoice-standard-invoice.js';

export type EInvoiceCorrection = {
  /** BG-3 comes from the credit note's `original_document`. */
  reference: { number: string; date: string };
  /** The snapshot of the one original that the credit note corrects. */
  original: EInvoiceSnapshot;
  /** Lines that reduce the price by a flat amount, without a quantity of the original unit. */
  amountOnlyLineIds: readonly string[];
};

export type EInvoiceCreditNoteInput = EInvoiceStandardInvoiceInput & {
  correction: EInvoiceCorrection;
};

function assertOneOriginal({
  snapshot,
  correction,
}: EInvoiceCreditNoteInput): void {
  const { number, date } = correction.reference;
  if (!number.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new EInvoiceMappingError(
      'MISSING_FACTS',
      'The number or date of the original invoice is missing.',
    );
  }
  const originalLines = new Set(
    correction.original.items.map((item) => item.id),
  );
  if (snapshot.items.some((item) => !originalLines.has(item.id))) {
    throw new EInvoiceMappingError(
      'MIXED_ORIGINALS',
      'A credit note can correct lines of one original invoice only.',
    );
  }
}

const sum = (values: string[]) =>
  values.reduce((total, value) => total.add(value), new Prisma.Decimal(0));

/** Lines, VAT buckets and totals must add up to the cent. */
function reconcile(snapshot: EInvoiceSnapshot): void {
  const { items, tax_breakdown, total_net, total_tax, total_gross } = snapshot;
  for (const bucket of tax_breakdown) {
    const lines = items.filter((item) => item.tax_rate === bucket.rate);
    if (!sum(lines.map((item) => item.net)).equals(bucket.net)) {
      mismatch(`net at ${bucket.rate} %`);
    }
  }
  if (!sum(items.map((item) => item.net)).equals(total_net)) {
    mismatch('net total');
  }
  if (!sum(tax_breakdown.map((bucket) => bucket.tax)).equals(total_tax)) {
    mismatch('VAT total');
  }
  const rounding = snapshot.rounding_amount ?? '0';
  if (!sum([total_net, total_tax, rounding]).equals(total_gross)) {
    mismatch('gross total');
  }
}

/** A flat price reduction is one dimensionless amount, not one hour or one piece. */
function creditUnits({ facts, correction }: EInvoiceCreditNoteInput) {
  return {
    ...facts,
    lineUnits: {
      ...facts.lineUnits,
      ...Object.fromEntries(
        correction.amountOnlyLineIds.map((id) => [id, { unit: 'c62' }]),
      ),
    },
  };
}

export function projectCreditNote(
  input: EInvoiceCreditNoteInput,
): EInvoiceDocument {
  // The credit lines carry no tax reason of their own, so the original decides the tax case.
  assertTaxCase({ snapshot: input.correction.original });
  assertTaxCase(input);
  assertOneOriginal(input);
  const buyer = buyerParty(input);
  assertComplete(input, buyer);
  reconcile(input.snapshot);
  return {
    ...projectDocument({ ...input, facts: creditUnits(input) }, buyer),
    correction: input.correction.reference,
    // The original's terms ask the buyer to pay; a credit note does not.
    paymentTerms: '',
  };
}
