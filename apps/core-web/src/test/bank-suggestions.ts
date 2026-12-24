import type { BankSuggestion } from '@/api/useBankReconciliation'

/** A suggestion that fully covers `amount` of one invoice named in the reference text. */
export function bankSuggestionFixture(
  invoiceId: string,
  invoiceNumber: string,
  amount: string,
  score = 90,
): BankSuggestion {
  return {
    invoiceId,
    invoiceNumber,
    customerName: 'Gerhard Moser',
    invoiceDate: '2026-11-01',
    dueDate: '2026-11-15',
    outstandingAmount: amount,
    suggestedAmount: amount,
    remainingInvoiceAmount: '0.00',
    unallocatedTransferAmount: '0.00',
    score,
    reasons: [{ code: 'INVOICE_NO_IN_REFERENCE', value: invoiceNumber }],
  }
}
