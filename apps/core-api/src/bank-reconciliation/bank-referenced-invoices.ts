import {
  CreditNoteStatus,
  InvoiceStatus,
  PaymentStatus,
  Prisma,
} from '@prisma/client';
import type { BankTransaction } from '@prisma/client';
import { computeInvoiceBalance } from '../finance/receivables/invoice-balance.js';
import { BANK_OPEN_INVOICE_STATUSES } from './bank-matching.query.js';
import type { BankReferencedInvoiceDto } from './bank-matching.dto.js';

const INVOICE_NUMBER_PATTERN =
  /(?<![\p{L}\p{N}/-])[A-Z]{1,5}-\d{4}-\d{3,}(?![\p{L}\p{N}/-])/giu;
const MAX_REFERENCED = 5;

export function extractInvoiceNumbers(reference: string | null): string[] {
  const found = (reference ?? '').match(INVOICE_NUMBER_PATTERN) ?? [];
  return [...new Set(found.map((number) => number.toUpperCase()))].slice(
    0,
    MAX_REFERENCED,
  );
}

type Referenced = {
  id: string;
  status: InvoiceStatus;
  currency: string | null;
  legal_entity_id: string | null;
  invoice_number: string | null;
  total_gross: Prisma.Decimal;
  credit_notes: { total_gross: Prisma.Decimal; credit_number: string | null }[];
  payments: { status: PaymentStatus; amount: Prisma.Decimal }[];
};

type Reason = BankReferencedInvoiceDto['reason'];

function referenceReason(
  invoice: Referenced,
  transfer: Pick<BankTransaction, 'legal_entity_id'>,
): Reason | null {
  if (invoice.legal_entity_id !== transfer.legal_entity_id)
    return 'OTHER_ENTITY';
  if (invoice.status === InvoiceStatus.CANCELLED) return 'CANCELLED';
  if (invoice.currency !== 'EUR') return 'FOREIGN_CURRENCY';
  if (invoice.status === InvoiceStatus.DRAFT) return 'DRAFT';
  if (
    invoice.payments.some(
      ({ status }) =>
        status === PaymentStatus.PENDING || status === PaymentStatus.UNKNOWN,
    )
  )
    return 'PAYMENT_PENDING';
  const { outstanding } = computeInvoiceBalance({
    total_gross: invoice.total_gross,
    payments: invoice.payments,
    credit_notes: invoice.credit_notes.map(({ total_gross }) => ({
      status: CreditNoteStatus.FINALIZED,
      total_gross,
    })),
  });
  const open =
    BANK_OPEN_INVOICE_STATUSES.includes(invoice.status) && outstanding.gt(0);
  if (open) return null;
  return invoice.credit_notes.length > 0 ? 'CREDITED' : 'PAID';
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
        select: { status: true, amount: true },
      },
    },
  });
  return invoices.flatMap((invoice) => {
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
}
