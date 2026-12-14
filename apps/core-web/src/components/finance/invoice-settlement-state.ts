import type { useInvoiceSettlement } from '@/api/useInvoiceSettlement'

type SettlementData = NonNullable<ReturnType<typeof useInvoiceSettlement>['data']>
export type SettlementPayment = SettlementData['payment']

const OPEN_PAYMENT_STATES = ['PENDING', 'UNKNOWN', 'SETTLED', 'SETTLED_EXTERNAL']
const OPEN_RECEIPT_STATES = ['PENDING', 'UNKNOWN']
const CANCELLATION_BLOCKING_STATES = ['PENDING', 'UNKNOWN', 'SIGNED']

/** Workshop invoices are ISSUED, sales-order (counter) invoices FINALIZED; both can be settled. */
export function isSettleableStatus(status: string): boolean {
  return status === 'ISSUED' || status === 'FINALIZED'
}

/** What the settlement actions offer for an invoice: record, reconcile or cancel a fiscal receipt. */
export function settlementState(
  invoiceStatus: string,
  payment: SettlementPayment | undefined,
  outstanding?: string,
) {
  const receipts = payment?.fiscalReceipts ?? []
  const signedNormal = receipts.find((receipt) => receipt.receiptType === 'NORMAL' && receipt.state === 'SIGNED')
  const hasOpenReceipt = receipts.some((receipt) => OPEN_RECEIPT_STATES.includes(receipt.state))

  const canRecord = !payment || payment.status === 'REJECTED' || !OPEN_PAYMENT_STATES.includes(payment.status)
  const nothingOutstanding = outstanding !== undefined && Number(outstanding) <= 0
  const cancellationInFlight = receipts.some(
    (receipt) => receipt.receiptType === 'CANCELLATION' && CANCELLATION_BLOCKING_STATES.includes(receipt.state),
  )

  return {
    hasOpenReceipt,
    signedNormal,
    showRecord: isSettleableStatus(invoiceStatus) && canRecord && !nothingOutstanding,
    showReconcile: Boolean(payment && hasOpenReceipt),
    showCancel: invoiceStatus === 'PAID' && Boolean(signedNormal) && !cancellationInFlight,
  }
}

/**
 * Whether the actions show at all: hidden, only the "fiscal off" hint, the "payment by admin" hint
 * (issuing role without the record permission, AUT-1602) or the actions themselves.
 */
export function settlementVisibility(
  canManage: boolean,
  rksvMode: string | undefined,
  invoiceStatus: string,
  canIssue = false,
): 'hidden' | 'fiscalOff' | 'adminOnly' | 'actions' {
  if (!canManage) return canIssue && isSettleableStatus(invoiceStatus) ? 'adminOnly' : 'hidden'
  if (rksvMode === 'OFF' || rksvMode === 'UNKNOWN') return 'fiscalOff'
  return isSettleableStatus(invoiceStatus) || invoiceStatus === 'PAID' ? 'actions' : 'hidden'
}
