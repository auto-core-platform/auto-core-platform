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
    tenant_id: scope.tenant_id,
    legal_entity_id: scope.legal_entity_id,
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
