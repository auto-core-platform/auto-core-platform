import type { Invoice } from '@/api/types'

type InvoiceBalanceFields = Pick<Invoice, 'status' | 'paid_amount' | 'outstanding_amount'>

export function hasInvoiceBalance(invoice: InvoiceBalanceFields): boolean {
  if (invoice.status === 'DRAFT' || invoice.status === 'CANCELLED') {
    return false
  }
  return invoice.paid_amount != null && invoice.outstanding_amount != null
}

export function isInvoicePartiallyPaid(invoice: InvoiceBalanceFields): boolean {
  if (!hasInvoiceBalance(invoice)) {
    return false
  }
  return Number(invoice.paid_amount) > 0 && Number(invoice.outstanding_amount) > 0
}

export function resolveSettlementOutstanding(
  settlementOutstanding: string | undefined,
  invoice: Pick<Invoice, 'outstanding_amount' | 'total_gross'>,
): string {
  return settlementOutstanding ?? invoice.outstanding_amount ?? invoice.total_gross
}
