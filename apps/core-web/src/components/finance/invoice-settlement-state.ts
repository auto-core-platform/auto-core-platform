import type { useInvoiceSettlement } from '@/api/useInvoiceSettlement'

type SettlementData = NonNullable<ReturnType<typeof useInvoiceSettlement>['data']>
export type SettlementPayment = SettlementData['payment']

const UNSIGNED_PAYMENT_STATES = ['PENDING', 'UNKNOWN']
const SETTLED_PAYMENT_STATES = ['SETTLED', 'SETTLED_EXTERNAL']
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

  const unsigned = Boolean(payment && UNSIGNED_PAYMENT_STATES.includes(payment.status))
  // Split payments: with a known open amount a settled payment does not stop the next one.
  // An open Storno blocks the next payment too.
  const canRecord =
    !unsigned &&
    !hasOpenReceipt &&
    (outstanding === undefined
      ? !payment || !SETTLED_PAYMENT_STATES.includes(payment.status)
      : Number(outstanding) > 0)
  const cancellationInFlight = receipts.some(
    (receipt) => receipt.receiptType === 'CANCELLATION' && CANCELLATION_BLOCKING_STATES.includes(receipt.state),
  )

  return {
    /** The server refuses every further payment until this one is signed or rejected. */
    isWaiting: unsigned,
    hasOpenReceipt,
    signedNormal,
    showRecord: isSettleableStatus(invoiceStatus) && canRecord,
    showReconcile: Boolean(payment && hasOpenReceipt),
    showCancel:
      (invoiceStatus === 'PAID' || isSettleableStatus(invoiceStatus)) &&
      Boolean(signedNormal) &&
      !cancellationInFlight,
  }
}

/** No manual cash/card record; ACP with TSE takes money in its register dialog instead (AUT-4489). */
export function takesNoRegisterPayment(rksvMode: string | undefined): boolean {
  return rksvMode === 'OFF' || rksvMode === 'UNKNOWN' || rksvMode === 'REQUIRED_ACP_TSE'
}

type SettlementVisibilityInput = {
  canManage: boolean
  rksvMode: string | undefined
  invoiceStatus: string
  canIssue?: boolean
  /** Open amount; undefined while unknown (not loaded or no read right). */
  outstanding?: string
  /** Bank reconciliation enabled and readable: the role may follow the link. */
  canOpenBank?: boolean
}

/**
 * Whether the actions show at all: hidden, only the "fiscal off" hint, the "payment by admin" hint
 * (issuing role without the record permission, AUT-1602), the bank link (AUT-2633) or the actions themselves.
 * Hints and the bank link only show for an open, issued invoice: never for PAID, DRAFT, cancelled
 * or fully paid/credited invoices.
 */
export function settlementVisibility({
  canManage,
  rksvMode,
  invoiceStatus,
  canIssue = false,
  outstanding,
  canOpenBank = false,
}: SettlementVisibilityInput): 'hidden' | 'fiscalOff' | 'adminOnly' | 'bankLink' | 'actions' {
  const open = isSettleableStatus(invoiceStatus) && !(outstanding !== undefined && Number(outstanding) <= 0)
  if (!canManage) {
    if (!open) return 'hidden'
    if (canOpenBank) return 'bankLink'
    return canIssue ? 'adminOnly' : 'hidden'
  }
  if (takesNoRegisterPayment(rksvMode)) return open ? 'fiscalOff' : 'hidden'
  return isSettleableStatus(invoiceStatus) || invoiceStatus === 'PAID' ? 'actions' : 'hidden'
}
