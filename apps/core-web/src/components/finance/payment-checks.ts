import { getApiErrorBody } from '@/api/api-error'

export type PaymentWarning =
  | { kind: 'BEFORE_INVOICE_DATE'; invoiceDate: string }
  | { kind: 'OLD_DATE' }
  | { kind: 'RECEIPT_NUMBER_USED'; invoiceId: string; invoiceNumber: string }

/** The reasons the API asks back before it books (AUT-3327), or null for any other error. */
export function readPaymentWarnings(error: unknown): PaymentWarning[] | null {
  const body = getApiErrorBody(error)
  if (body?.code !== 'PAYMENT_CONFIRMATION_REQUIRED' || !Array.isArray(body.paymentWarnings)) return null
  return body.paymentWarnings as PaymentWarning[]
}

export type ExternalReceiptIssues = {
  /** Field issue codes, translated at the field; null while the field may be sent. */
  number: 'SETTLEMENT_RECEIPT_NUMBER_REQUIRED' | null
  date: 'required' | 'SETTLEMENT_RECEIPT_DATE_IN_FUTURE' | null
}

export function externalReceiptIssues(number: string, date: string, today: string): ExternalReceiptIssues {
  return {
    number: number.trim() ? null : 'SETTLEMENT_RECEIPT_NUMBER_REQUIRED',
    date: !date ? 'required' : date > today ? 'SETTLEMENT_RECEIPT_DATE_IN_FUTURE' : null,
  }
}
