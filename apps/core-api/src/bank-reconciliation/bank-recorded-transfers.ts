import { PaymentMethod, PaymentStatus, Prisma } from '@prisma/client';
import type { BankTransaction } from '@prisma/client';
import type { BankRecordedTransferDto } from './bank-matching.dto.js';
import { extractInvoiceNumbers } from './bank-referenced-invoices.js';

/**
 * AUT-2913: a transfer recorded by hand on the invoice (AUT-2640) has no statement line and carries a value date.
 * Allocations booked from a statement never have one, so the date tells the two kinds apart.
 */
export function recordedTransferWhere(
  scope: Pick<BankTransaction, 'tenant_id' | 'legal_entity_id'>,
  siteIds: string[],
): Prisma.PaymentWhereInput {
  return {
    ...unlinkedTransferWhere(scope.tenant_id, siteIds),
    legal_entity_id: scope.legal_entity_id,
  };
}

/** Manual transfers without a statement line, across the legal entities of the tenant. */
function unlinkedTransferWhere(
  tenantId: string,
  siteIds: string[],
): Prisma.PaymentWhereInput {
  return {
    tenant_id: tenantId,
    site_id: { in: siteIds },
    method: PaymentMethod.BANK_TRANSFER,
    status: PaymentStatus.SETTLED,
    bank_transaction_id: null,
    transfer_date: { not: null },
  };
}

/** Manually recorded transfers on invoices named in the reference whose amount equals the whole statement line. */
export async function loadRecordedTransfers(
  db: Prisma.TransactionClient,
  scope: { transfer: BankTransaction; siteIds: string[] },
): Promise<BankRecordedTransferDto[]> {
  const { transfer, siteIds } = scope;
  const numbers = extractInvoiceNumbers(transfer.reference_text);
  if (!numbers.length) return [];
  const payments = await db.payment.findMany({
    where: {
      ...recordedTransferWhere(transfer, siteIds),
      amount: transfer.amount,
      invoice: {
        tenant_id: transfer.tenant_id,
        legal_entity_id: transfer.legal_entity_id,
        site_id: { in: siteIds },
        invoice_number: { in: numbers },
      },
    },
    orderBy: [{ transfer_date: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      invoice_id: true,
      amount: true,
      transfer_date: true,
      invoice: { select: { invoice_number: true } },
    },
  });
  return payments.map((payment) => ({
    paymentId: payment.id,
    invoiceId: payment.invoice_id,
    invoiceNumber: payment.invoice.invoice_number ?? '',
    amount: payment.amount.toFixed(2),
    transferDate: payment.transfer_date?.toISOString().slice(0, 10) ?? null,
  }));
}

/** True when the invoice already holds an unlinked manual transfer of exactly this amount. */
export async function hasRecordedTransferOfAmount(
  db: Prisma.TransactionClient,
  scope: {
    transfer: BankTransaction;
    siteIds: string[];
    invoiceId: string;
    amount: Prisma.Decimal;
  },
): Promise<boolean> {
  const found = await db.payment.findFirst({
    where: {
      ...recordedTransferWhere(scope.transfer, scope.siteIds),
      invoice_id: scope.invoiceId,
      amount: scope.amount,
    },
    select: { id: true },
  });
  return found !== null;
}

type RatedPayment = {
  transfer: BankTransaction;
  /** What is still to allocate. */
  available: Prisma.Decimal;
  /** The invoice the payment would be booked on, if any. */
  invoiceId: string | undefined;
};

type RecordedRow = {
  invoice_id: string;
  amount: Prisma.Decimal;
  legal_entity_id: string | null;
  invoice: { invoice_number: string | null; legal_entity_id: string | null };
};

/**
 * The row asks for a decision: it sits on the suggested invoice with the amount to allocate, or a
 * still whole statement line could take it over (same rule as `loadRecordedTransfers`).
 */
function concerns(
  row: RecordedRow,
  { transfer, available, invoiceId }: RatedPayment,
  numbers: ReadonlySet<string>,
): boolean {
  if (row.legal_entity_id !== transfer.legal_entity_id) return false;
  if (row.invoice_id === invoiceId && row.amount.eq(available)) return true;
  return (
    available.eq(transfer.amount) &&
    row.amount.eq(transfer.amount) &&
    row.invoice.legal_entity_id === transfer.legal_entity_id &&
    numbers.has(row.invoice.invoice_number ?? '')
  );
}

/** Ids of the incoming payments that a hand-recorded transfer concerns, in one query (AUT-2924). */
export async function findPaymentsWithRecordedTransfer(
  db: Prisma.TransactionClient,
  scope: {
    tenantId: string;
    siteIds: string[];
    payments: readonly RatedPayment[];
  },
): Promise<Set<string>> {
  const { tenantId, siteIds } = scope;
  const payments = scope.payments.map((payment) => ({
    ...payment,
    numbers: new Set(extractInvoiceNumbers(payment.transfer.reference_text)),
  }));
  const invoiceIds = payments.flatMap(({ invoiceId }) => invoiceId ?? []);
  const numbers = [...new Set(payments.flatMap((p) => [...p.numbers]))];
  if (!invoiceIds.length && !numbers.length) return new Set();
  const rows = await db.payment.findMany({
    where: {
      ...unlinkedTransferWhere(tenantId, siteIds),
      amount: { in: payments.map(({ available }) => available) },
      OR: [
        { invoice_id: { in: invoiceIds } },
        {
          invoice: {
            tenant_id: tenantId,
            site_id: { in: siteIds },
            invoice_number: { in: numbers },
          },
        },
      ],
    },
    select: {
      invoice_id: true,
      amount: true,
      legal_entity_id: true,
      invoice: { select: { invoice_number: true, legal_entity_id: true } },
    },
  });
  return new Set(
    payments
      .filter((payment) =>
        rows.some((row) => concerns(row, payment, payment.numbers)),
      )
      .map(({ transfer }) => transfer.id),
  );
}
