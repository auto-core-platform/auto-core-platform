import { Prisma } from '@prisma/client';
import {
  allocateCreditLineAmounts,
  allocateCreditNetAmount,
} from '../../credit-notes/credit-note-allocation.js';
import { withStructuredFacts } from '../../credit-notes/credit-note-e-invoice.js';
import {
  buildCreditNoteLineSnapshot,
  buildCreditNoteSnapshot,
  extractOriginalLineSnapshots,
} from '../../credit-notes/credit-note-snapshot.js';
import type { IssuedInvoiceSnapshot } from '../../invoices/invoice-snapshot-v3.js';
import type { EInvoiceCreditNoteInput } from './einvoice-credit-note.js';
import type { EInvoiceProfile } from './einvoice-profile.registry.js';
import {
  type FixtureOptions,
  invoiceInput,
} from './einvoice-standard-invoice.spec.support.js';

/** By original line ID: the credited quantity, or a price reduction without a quantity. */
export type CreditFixtureLine = { quantity: string } | { netAmount: string };

/** One AW of three, one part of two and 2.00 off the book. */
export const partialCredit: Record<string, CreditFixtureLine> = {
  'line-1': { quantity: '1' },
  'line-2': { quantity: '1' },
  'line-3': { netAmount: '2.00' },
};

/** A partial credit as core allocates and freezes it, against the standard invoice fixture. */
export function creditNoteInput(
  profile: EInvoiceProfile,
  lines: Record<string, CreditFixtureLine> = partialCredit,
  options: FixtureOptions = {},
): EInvoiceCreditNoteInput {
  const invoice = invoiceInput(profile, options);
  const original = invoice.snapshot as IssuedInvoiceSnapshot;
  const balances = extractOriginalLineSnapshots(original);
  const lineSnapshots = Object.entries(lines).map(([id, credit]) => {
    const originalSnapshotItem = original.items.find((item) => item.id === id)!;
    const balance = balances.find((line) => line.id === id)!;
    const amounts =
      'quantity' in credit
        ? allocateCreditLineAmounts({
            original: balance,
            creditQuantity: new Prisma.Decimal(credit.quantity),
            priorCredits: [],
          })
        : allocateCreditNetAmount({
            original: balance,
            netAmount: new Prisma.Decimal(credit.netAmount),
            taxRate: new Prisma.Decimal(originalSnapshotItem.tax_rate),
            priorCredits: [],
          });
    return buildCreditNoteLineSnapshot({
      originalItemId: id,
      originalSnapshotItem,
      ...amounts,
      isAmountCredit: 'netAmount' in credit,
    });
  });
  const built = buildCreditNoteSnapshot({
    originalSnapshot: original,
    originalInvoiceId: 'invoice-1',
    originalInvoiceNumber: invoice.invoiceNumber,
    originalInvoiceDate: new Date(`${original.date}T12:00:00Z`),
    reason: 'Kratzer',
    creditDate: new Date('2027-01-12T10:00:00Z'),
    isFullCredit: false,
    lineSnapshots,
    committedAt: new Date('2027-01-12T10:00:00Z'),
  });
  const snapshot = withStructuredFacts(built, original);
  return {
    ...invoice,
    invoiceNumber: 'CN-2027-0001',
    snapshot,
    correction: {
      reference: snapshot.original_document,
      original,
      amountOnlyLineIds: Object.entries(lines)
        .filter(([, credit]) => 'netAmount' in credit)
        .map(([id]) => id),
    },
  };
}
