import {
  CreditNoteStatus,
  InvoiceStatus,
  InvoiceWriteOffReason,
  PaymentStatus,
  Prisma,
} from '@prisma/client';
import type { BankTransaction } from '@prisma/client';
import { computeInvoiceBalance } from '../finance/receivables/invoice-balance.js';
import { BANK_OPEN_INVOICE_STATUSES } from './bank-matching.query.js';
import type { BankReferencedInvoiceDto } from './bank-matching.dto.js';

const MAX_TOKENS = 20;
const TOKEN_SEPARATOR = /[\s,;:()[\]]+/u;
const EDGE_PUNCTUATION = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;

/**
 * Candidate invoice numbers: the reference's tokens that contain a digit. The format is
 * tenant-configurable, so it is not guessed; the database lookup decides what exists.
 * Both the spelling in the text and its upper-case form are looked up.
 */
export function extractInvoiceNumbers(reference: string | null): string[] {
  const tokens = (reference ?? '')
    .split(TOKEN_SEPARATOR)
    .map((token) => token.replace(EDGE_PUNCTUATION, ''))
    .filter((token) => /\d/u.test(token));
  const unique = [...new Set(tokens)].slice(0, MAX_TOKENS);
  return [...new Set(unique.flatMap((token) => [token, token.toUpperCase()]))];
}

type Referenced = {
  id: string;
  status: InvoiceStatus;
  currency: string | null;
  legal_entity_id: string | null;
  invoice_number: string | null;
  total_gross: Prisma.Decimal;
  credit_notes: { total_gross: Prisma.Decimal; credit_number: string | null }[];
  payments: {
    status: PaymentStatus;
    amount: Prisma.Decimal;
    bank_transaction_id: string | null;
  }[];
  write_offs: { amount: Prisma.Decimal; reason: InvoiceWriteOffReason }[];
};

type Reason = BankReferencedInvoiceDto['reason'];

function hasPendingPayment({ payments }: Referenced): boolean {
  return payments.some(
    ({ status }) =>
      status === PaymentStatus.PENDING || status === PaymentStatus.UNKNOWN,
  );
}

function balanceOf(invoice: Referenced) {
  return computeInvoiceBalance({
    total_gross: invoice.total_gross,
    payments: invoice.payments,
    write_offs: invoice.write_offs,
    credit_notes: invoice.credit_notes.map(({ total_gross }) => ({
      status: CreditNoteStatus.FINALIZED,
      total_gross,
    })),
  });
}

function isStillOpen(invoice: Referenced): boolean {
  const { outstanding } = balanceOf(invoice);
  return (
    !invoice.total_gross.gt(0) ||
    (BANK_OPEN_INVOICE_STATUSES.includes(invoice.status) && outstanding.gt(0))
  );
}

function blockedReason(
  invoice: Referenced,
  transfer: Pick<BankTransaction, 'legal_entity_id'>,
): Reason | null {
  if (invoice.legal_entity_id !== transfer.legal_entity_id)
    return 'OTHER_ENTITY';
  if (invoice.status === InvoiceStatus.CANCELLED) return 'CANCELLED';
  if (invoice.currency && invoice.currency !== 'EUR') return 'FOREIGN_CURRENCY';
  return hasPendingPayment(invoice) ? 'PAYMENT_PENDING' : null;
}

function referenceReason(
  invoice: Referenced,
  transfer: Pick<BankTransaction, 'id' | 'legal_entity_id'>,
): Reason | null {
  const blocked = blockedReason(invoice, transfer);
  if (blocked || isStillOpen(invoice)) return blocked;
  // Paid by this very transfer (partial allocation): not an overpayment.
  const paidByTransfer = invoice.payments.some(
    ({ bank_transaction_id }) => bank_transaction_id === transfer.id,
  );
  if (paidByTransfer) return null;
  // AUT-4237: money for a bad debt is a recovery, not an overpayment.
  if (balanceOf(invoice).badDebt.gt(0)) return 'WRITTEN_OFF';
  return invoice.credit_notes.length > 0 ? 'CREDITED' : 'PAID';
}

/**
 * AUT-2923: named invoices of a site the user cannot access. Only the number is read, never
 * status, amount or customer. A number that does not exist stays silent.
 */
async function loadInaccessibleInvoices(
  db: Prisma.TransactionClient,
  scope: { transfer: BankTransaction; siteIds: string[]; numbers: string[] },
): Promise<BankReferencedInvoiceDto[]> {
  const { transfer, siteIds, numbers } = scope;
  const hidden = await db.invoice.findMany({
    where: {
      tenant_id: transfer.tenant_id,
      site_id: { not: null, notIn: siteIds },
      invoice_number: { in: numbers },
      // Already paid by this very transfer: nothing left to hand over.
      payments: {
        none: {
          tenant_id: transfer.tenant_id,
          bank_transaction_id: transfer.id,
          status: PaymentStatus.SETTLED,
        },
      },
    },
    select: { invoice_number: true },
  });
  return hidden.map(({ invoice_number }) => ({
    invoiceId: null,
    invoiceNumber: invoice_number ?? '',
    reason: 'NO_SITE_ACCESS',
    creditNoteNumbers: [],
  }));
}

/** Invoice numbers named in the reference that cannot be allocated, with the reason. */
export async function loadReferencedInvoices(
  db: Prisma.TransactionClient,
  scope: { transfer: BankTransaction; siteIds: string[] },
): Promise<BankReferencedInvoiceDto[]> {
  const { transfer, siteIds } = scope;
  const numbers = extractInvoiceNumbers(transfer.reference_text);
  if (!numbers.length) return [];
  const invoices = await db.invoice.findMany({
    where: {
      tenant_id: transfer.tenant_id,
      site_id: { in: siteIds },
      invoice_number: { in: numbers },
    },
    orderBy: { invoice_number: 'asc' },
    select: {
      id: true,
      status: true,
      currency: true,
      legal_entity_id: true,
      invoice_number: true,
      total_gross: true,
      credit_notes: {
        where: {
          tenant_id: transfer.tenant_id,
          status: CreditNoteStatus.FINALIZED,
        },
        orderBy: { id: 'asc' },
        select: { total_gross: true, credit_number: true },
      },
      write_offs: {
        where: { tenant_id: transfer.tenant_id, reversed_on: null },
        select: { amount: true, reason: true },
      },
      payments: {
        where: {
          tenant_id: transfer.tenant_id,
          status: {
            in: [
              PaymentStatus.SETTLED,
              PaymentStatus.SETTLED_EXTERNAL,
              PaymentStatus.PENDING,
              PaymentStatus.UNKNOWN,
            ],
          },
        },
        orderBy: { id: 'asc' },
        select: { status: true, amount: true, bank_transaction_id: true },
      },
    },
  });
  const blocked: BankReferencedInvoiceDto[] = invoices.flatMap((invoice) => {
    const reason = referenceReason(invoice, transfer);
    if (!reason) return [];
    return [
      {
        invoiceId: invoice.id,
        invoiceNumber: invoice.invoice_number ?? '',
        reason,
        creditNoteNumbers: invoice.credit_notes.flatMap(({ credit_number }) =>
          credit_number ? [credit_number] : [],
        ),
      },
    ];
  });
  const inaccessible = await loadInaccessibleInvoices(db, {
    transfer,
    siteIds,
    numbers,
  });
  return [...blocked, ...inaccessible].sort((a, b) =>
    a.invoiceNumber.localeCompare(b.invoiceNumber),
  );
}
