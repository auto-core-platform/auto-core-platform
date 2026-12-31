import type { SalesOrder } from '@/api/types'
import type { OrderSupply } from './sales-order-line-state'

export type SalesOrderMainActionKind =
  | 'convertQuote'
  | 'advance'
  | 'confirmAndOrder'
  | 'orderParts'
  | 'openSupplierOrder'
  | 'openDownPayment'
  | 'createInvoice'
  | 'openInvoiceDraft'
  | 'recordPayment'
  | 'checkout'
  | 'handOver'

/**
 * Open amount of the issued invoice. `none`: there is no such invoice; `unknown`: it is loading or the member may not see
 * it; `failed`: it could not be loaded.
 */
export type Outstanding = number | 'none' | 'unknown' | 'failed'

export type SalesOrderMainActionReason = 
  | 'noItems'
  | 'partsMissing'
  | 'supplyUnknown'
  | 'notSent'
  | 'onTheWay'
  | 'downPaymentOpen'
  | 'draftElsewhere'
  | 'amountUnknown'
  | 'paymentOpen'
  | 'settled'
  | 'delivered'

export interface SalesOrderMainAction {
  /** The only filled button of the page; none when there is nothing to do here. */
  main: SalesOrderMainActionKind | null
  /** The quiet button next to it. */
  beside: 'advance' | 'partialInvoice' | 'checkout' | null
  /** Said next to the action, or instead of it. */
  reason: SalesOrderMainActionReason | null
}

export interface SalesOrderSituation {
  status: SalesOrder['status']
  invoiceStatus: NonNullable<SalesOrder['invoice']>['status'] | null
  outstanding: Outstanding
  hasItems: boolean
  /** Down payments or the demand of the site are still loading: the step is not decided yet, so it does not jump. */
  loading: boolean
  /** A down payment was asked for and is not fully paid: the draft is possible, but the server refuses to issue it until then. */
  downPaymentOpen: boolean
  supply: OrderSupply['kind']
  /** The server offers the handover with a delivery note; the invoice then follows monthly (AUT-4530). */
  handoverOffered: boolean
  /** At least one part of the order is in stock: that much can be billed already. */
  anyInStock: boolean
  /** The site has a demand for this order that a supplier order can take up. */
  orderable: boolean
  may: { update: boolean; invoice: boolean; purchase: boolean; openSupplierOrder: boolean; takePayment: boolean }
}

const action = (
  main: SalesOrderMainAction['main'],
  reason: SalesOrderMainAction['reason'] = null,
  beside: SalesOrderMainAction['beside'] = null,
): SalesOrderMainAction => ({ main, reason, beside })

/** An issued invoice: only its payment is left. */
function invoicedAction({ invoiceStatus, outstanding, may }: SalesOrderSituation): SalesOrderMainAction {
  if (invoiceStatus === 'CANCELLED') return action(null)
  if (outstanding === 'failed') return action(null, 'amountUnknown')
  if (typeof outstanding !== 'number') return action(null)
  if (outstanding <= 0) return action(null, 'settled')
  return may.takePayment ? action('recordPayment') : action(null, 'paymentOpen')
}

function missingAction({ status, orderable, may }: SalesOrderSituation, beside: SalesOrderMainAction['beside']): SalesOrderMainAction {
  if (status === 'DRAFT' && may.update) {
    return may.purchase ? action('confirmAndOrder', null, beside) : action('advance', 'partsMissing', beside)
  }
  return orderable && may.purchase ? action('orderParts', null, beside) : action(null, 'partsMissing', beside)
}

/** Everything is there or in stock: hand it over or bill it; who may not bill moves the order on. */
function availableAction({ status, downPaymentOpen, handoverOffered, may }: SalesOrderSituation): SalesOrderMainAction {
  if (!may.invoice) return action(may.update ? 'advance' : null)
  const beside = status === 'DRAFT' && may.update ? 'advance' : null
  if (downPaymentOpen) return action('openDownPayment', 'downPaymentOpen', beside)
  return action(handoverOffered ? 'handOver' : 'createInvoice', null, beside)
}

type OpenOrderStep = (situation: SalesOrderSituation, beside: SalesOrderMainAction['beside']) => SalesOrderMainAction

const OPEN_ORDER_STEPS: Record<OrderSupply['kind'], OpenOrderStep> = {
  loading: () => action(null),
  unknown: (_situation, beside) => action(null, 'supplyUnknown', beside),
  missing: missingAction,
  prepared: ({ may }, beside) => action(may.openSupplierOrder ? 'openSupplierOrder' : null, 'notSent', beside),
  ordered: (_situation, beside) => action(null, 'onTheWay', beside),
  available: availableAction,
}

function openOrderAction(situation: SalesOrderSituation): SalesOrderMainAction {
  const { hasItems, loading, supply, anyInStock, downPaymentOpen, may } = situation
  if (!hasItems) return action(may.invoice ? 'createInvoice' : null, 'noItems')
  if (loading) return action(null)
  const partial = anyInStock && may.invoice && !downPaymentOpen
  return OPEN_ORDER_STEPS[supply](situation, partial ? 'partialInvoice' : null)
}

/** The next useful step of a sales order, exactly one per situation (AUT-4741). */
export function salesOrderMainAction(situation: SalesOrderSituation): SalesOrderMainAction {
  const { status, invoiceStatus, may } = situation
  if (status === 'QUOTE') return action(may.update ? 'convertQuote' : null)
  if (status === 'QUOTE_REJECTED' || status === 'CANCELLED') return action(null)
  if (invoiceStatus === 'DRAFT') return may.invoice ? action('openInvoiceDraft') : action(null, 'draftElsewhere')
  if (invoiceStatus !== null || status === 'INVOICED') return invoicedAction(situation)
  if (status === 'DELIVERED') return action(null, 'delivered')
  return openOrderAction(situation)
}

/**
 * Steps that "Kassieren" does as well, together with the payment. For `handOver` it is the other way, the invoice at once,
 * so it stays beside it.
 */
const BEFORE_PAYMENT: ReadonlyArray<SalesOrderMainActionKind | null> = ['createInvoice', 'openInvoiceDraft', 'recordPayment', 'handOver']

/**
 * "Kassieren" (AUT-4731) is the main action for a walk-in customer and the quiet button for everyone else. While it
 * cannot run it never takes the place of a step that can.
 */
export function withCheckout(
  next: SalesOrderMainAction,
  { loading, offered, walkIn, reason }: { loading: boolean; offered: boolean; walkIn: boolean; reason: string | null },
): SalesOrderMainAction {
  if (!BEFORE_PAYMENT.includes(next.main)) return next
  // Not decided yet, so the button does not change under the hand.
  if (loading && walkIn) return action(null)
  if (!offered) return next
  return walkIn && !reason ? action('checkout') : { ...next, beside: 'checkout' }
}

export interface AmountDue {
  /** Down payments received, also the part of one that is not fully paid. */
  paid: number
  /** What is still missing on down payments that were asked for; it does not lower the amount to pay. */
  requested: number
  /** Still to pay; negative when more was paid than the order is worth, null while the invoice's open amount is not known. */
  due: number | null
}

/** What the customer still has to pay; an issued invoice knows it better than the order. */
export function salesOrderAmountDue(
  gross: number,
  payments: ReadonlyArray<{ status: string; gross: number | string; paid?: number | string }>,
  outstanding: Outstanding,
): AmountDue {
  const round = (value: number) => Math.round(value * 100) / 100
  let paid = 0
  let requested = 0
  for (const payment of payments) {
    if (payment.status === 'CANCELLED') continue
    // Already taken off an earlier invoice: it does not pay for what is billed next.
    if (payment.status === 'DEDUCTED' && outstanding === 'none') continue
    // A settled down payment counts in full, also when a small rest was written off.
    const received = Number(payment.status === 'OPEN' ? (payment.paid ?? 0) : payment.gross)
    paid += received
    requested += Number(payment.gross) - received
  }
  paid = round(paid)
  const due = outstanding === 'none' ? round(gross - paid) : outstanding
  return { paid, requested: round(requested), due: typeof due === 'number' ? due : null }
}
