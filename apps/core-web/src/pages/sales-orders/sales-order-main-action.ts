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

export type SalesOrderMainActionReason = 'noItems' | 'partsMissing' | 'notSent' | 'onTheWay' | 'downPaymentOpen' | 'draftElsewhere' | 'paymentOpen' | 'settled'

export interface SalesOrderMainAction {
  /** The only filled button of the page; none when there is nothing to do here. */
  main: SalesOrderMainActionKind | null
  /** The quiet button next to it. */
  beside: 'advance' | 'partialInvoice' | null
  /** Said next to the action, or instead of it. */
  reason: SalesOrderMainActionReason | null
}

export interface SalesOrderSituation {
  status: SalesOrder['status']
  invoiceStatus: NonNullable<SalesOrder['invoice']>['status'] | null
  /** Open amount of the issued invoice; null while it is unknown. */
  outstanding: number | null
  hasItems: boolean
  /** A down payment was asked for and is not fully paid: the server refuses any invoice until then. */
  downPaymentOpen: boolean
  supply: OrderSupply['kind']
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
  if (outstanding === null || invoiceStatus === 'CANCELLED') return action(null)
  if (outstanding <= 0) return action(null, 'settled')
  return may.takePayment ? action('recordPayment') : action(null, 'paymentOpen')
}

function missingAction({ status, orderable, may }: SalesOrderSituation, beside: SalesOrderMainAction['beside']): SalesOrderMainAction {
  if (status === 'DRAFT' && may.update) {
    return may.purchase ? action('confirmAndOrder', null, beside) : action('advance', 'partsMissing', beside)
  }
  return orderable && may.purchase ? action('orderParts', null, beside) : action(null, 'partsMissing', beside)
}

/** Everything is there or in stock: bill it; who may not bill moves the order on. */
function availableAction({ status, downPaymentOpen, may }: SalesOrderSituation): SalesOrderMainAction {
  if (!may.invoice) return action(may.update ? 'advance' : null)
  const beside = status === 'DRAFT' && may.update ? 'advance' : null
  if (downPaymentOpen) return action('openDownPayment', 'downPaymentOpen', beside)
  return action('createInvoice', null, beside)
}

type OpenOrderStep = (situation: SalesOrderSituation, beside: SalesOrderMainAction['beside']) => SalesOrderMainAction

const OPEN_ORDER_STEPS: Record<OrderSupply['kind'], OpenOrderStep> = {
  loading: () => action(null),
  missing: missingAction,
  prepared: ({ may }, beside) => action(may.openSupplierOrder ? 'openSupplierOrder' : null, 'notSent', beside),
  ordered: (_situation, beside) => action(null, 'onTheWay', beside),
  available: availableAction,
}

function openOrderAction(situation: SalesOrderSituation): SalesOrderMainAction {
  const { hasItems, supply, anyInStock, downPaymentOpen, may } = situation
  if (!hasItems) return action(may.invoice ? 'createInvoice' : null, 'noItems')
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
  return openOrderAction(situation)
}

export interface AmountDue {
  /** Down payments received. */
  paid: number
  /** Down payments asked for and not paid yet; they do not lower the amount to pay. */
  requested: number
  /** Still to pay; negative when more was paid than the order is worth. */
  due: number
}

/** What the customer still has to pay; an issued invoice knows it better than the order. */
export function salesOrderAmountDue(
  gross: number,
  payments: ReadonlyArray<{ status: string; gross: number | string }>,
  outstanding: number | null,
): AmountDue {
  const sum = (statuses: string[]) =>
    payments.filter((payment) => statuses.includes(payment.status)).reduce((total, payment) => total + Number(payment.gross), 0)
  const round = (value: number) => Math.round(value * 100) / 100
  const paid = round(sum(['PAID', 'DEDUCTED']))
  return { paid, requested: round(sum(['OPEN'])), due: outstanding ?? round(gross - paid) }
}
