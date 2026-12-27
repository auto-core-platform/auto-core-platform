import type { JournalDetail } from './payment-journal-queries.js';
import { isNonMoney, type JournalEntry } from './payment-journal-entries.js';
import type { PaymentJournalRowDto } from './payment-journal.dto.js';

/** Receipt number of a signed RKSV receipt (`response_body.receipt_number`). */
function fiscalNumber(detail: JournalDetail): string | null {
  const body = detail.fiscal_receipts[0]?.response_body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const value = body.receipt_number;
  return typeof value === 'string' || typeof value === 'number'
    ? String(value)
    : null;
}

function userName(user: JournalDetail['recorded_by_user']): string | null {
  if (!user) return null;
  const name = [user.firstName, user.lastName].filter(Boolean).join(' ');
  return name || user.email;
}

function customerName(customer: JournalDetail['invoice']['customer']): string {
  return (
    customer.company_name ||
    [customer.first_name, customer.last_name].filter(Boolean).join(' ')
  );
}

export function toJournalRow(
  entry: JournalEntry,
  detail: JournalDetail,
): PaymentJournalRowDto {
  return {
    id: entry.kind === 'REVERSAL' ? `${entry.paymentId}:R` : entry.paymentId,
    kind: entry.kind,
    date: entry.date,
    recordedAt: entry.recordedAt.toISOString(),
    valueDate: entry.valueDate,
    invoiceId: detail.invoice.id,
    invoiceNumber: detail.invoice.invoice_number,
    customerName: customerName(detail.invoice.customer),
    siteName: detail.site.name,
    method: entry.method,
    ...(entry.method === 'CREDIT_REFUND'
      ? { payoutWay: detail.payout_way }
      : {}),
    amount: entry.amount.toFixed(2),
    currency: entry.currency,
    countsAsMoney: !isNonMoney(entry.method),
    reversed: entry.kind === 'PAYMENT' && detail.status === 'REVERSED',
    reference:
      detail.transfer_reference ??
      detail.bank_transaction?.reference_text ??
      null,
    receiptNumber: detail.external_receipt_number ?? fiscalNumber(detail),
    userName: userName(detail.recorded_by_user),
  };
}
