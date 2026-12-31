import { useMemo } from 'react'
import type { TFunction } from 'i18next'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { SalesOrder } from '@/api/types'
import { menuEntry } from '@/components/document/DocumentMoreMenu'
import { useRecordActions, type PageAction, type PageStep } from '@/components/page/page-actions'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { createSalesOrderPrintActions } from '@/features/actions/sales-order-print-actions'
import {
  createSalesOrderAdvanceStatusAction,
  createSalesOrderInvoiceAction,
  createSalesOrderPartialInvoiceAction,
  createSalesOrderReleasePicksAction,
  createSalesOrderRowActions,
  type SalesOrderRowActionContext,
} from '@/features/actions/sales-order-row-actions'
import { useStableRun } from '@/features/actions/use-stable-run'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { isSalesQuoteStatus } from '@/lib/sales-quote-status'
import type { SalesOrderMainAction } from './sales-order-main-action'
import { SalesOrderScannerCode } from './SalesOrderScannerCode'
import type { SalesOrderCheckoutStep } from './use-sales-order-checkout'
import type { SalesOrderHandOverStep } from './useSalesOrderHandOver'
import { useSalesOrderAdvanceStatusHandler } from './use-sales-order-advance-status-handler'
import { useSalesQuoteSteps } from './use-sales-quote-steps'
import { useSalesOrderCancel } from './useSalesOrderCancel'
import { useSalesOrderDeleteHandler } from './use-sales-order-delete-handler'
import { useSalesOrderReleasePicksHandler } from './use-sales-order-release-picks-handler'

type OrderStep = PageStep<SalesOrder, SalesOrderRowActionContext>

type Situation = {
  /** What the bar at the end of the page offers already. */
  next: SalesOrderMainAction
  checkout: SalesOrderCheckoutStep
  handOver: SalesOrderHandOverStep
  /** The lines are being saved or are not valid: nothing is billed from this state. */
  pending: boolean
  /** A step of the order is running, here or in the bar: no other one starts. */
  busy: boolean
  /** The running step is the change to the next status. */
  advancing: boolean
  /** Only the lines: a quote cannot go out from this state. */
  editorBlocked: boolean
  onCreateInvoice: (order: SalesOrder) => void
  onCreatePartialInvoice: (order: SalesOrder) => void
}

const isInvoiceStep = ({ main }: SalesOrderMainAction) => main === 'createInvoice' || main === 'openInvoiceDraft'

/** Billing: the partial invoice beside the main button, and the invoice itself while another step is the main one. */
function invoiceSteps(t: TFunction<'sales'>, invoiceIsMain: boolean, partialBeside: boolean, pending: boolean): OrderStep[] {
  return [
    ...(invoiceIsMain ? [] : [{ place: 'more' as const, action: createSalesOrderInvoiceAction(t), pending }]),
    ...(partialBeside ? [{ place: 'beside' as const, action: createSalesOrderPartialInvoiceAction(t), pending }] : []),
  ]
}

/** "Kassieren" beside the main action. The page offers it in Cmd+K itself (`useSalesOrderCheckout`). */
function checkoutEntry({ next, checkout, pending }: Situation): PageAction[] {
  if (next.beside !== 'checkout') return []
  const disabled = pending || checkout.reason !== null
  return menuEntry(checkout.action, checkout.record, checkout.context, checkout.access, { disabled }).map((entry) => ({ ...entry, place: 'beside', reason: checkout.reason, note: checkout.reason }))
}

/** "Übergeben" in "⋯" while another step is the main one. The page offers it in Cmd+K itself (`useSalesOrderHandOver`). */
function handOverEntry({ next, handOver, pending, busy }: Situation): PageAction[] {
  if (next.main === 'handOver') return []
  const disabled = pending || busy || handOver.opening
  return menuEntry(handOver.action, handOver.record, handOver.context, handOver.access, { disabled }).map((entry) => ({ ...entry, place: 'more' }))
}

/** Scanners read umlauts differently, so only a plain number gets a code; a quote has nothing to scan yet. */
function scannerCode({ status, scanner_number: number }: SalesOrder) {
  if (!number || isSalesQuoteStatus(status) || !/^[ -~]+$/.test(number)) return null
  return <SalesOrderScannerCode value={number} />
}

function useStepContext({ onCreateInvoice, onCreatePartialInvoice }: Situation, onCancel: SalesOrderRowActionContext['onCancel']) {
  const { t } = useTranslation('sales')
  const navigate = useNavigate()
  const onAdvanceStatus = useSalesOrderAdvanceStatusHandler()
  const onReleasePicks = useSalesOrderReleasePicksHandler()
  const onDelete = useSalesOrderDeleteHandler({ onDeleted: () => navigate(APP_ROUTE_PATHS.salesOrders) })
  // The same functions on every render, so that Cmd+K does not get the steps again each time.
  const advance = useStableRun(onAdvanceStatus)
  const release = useStableRun((id: string) => void onReleasePicks(id))
  const remove = useStableRun(onDelete)
  const invoice = useStableRun(onCreateInvoice)
  const partial = useStableRun(onCreatePartialInvoice)
  return useMemo<SalesOrderRowActionContext>(
    () => ({
      t, navigate, onAdvanceStatus: advance, onReleasePicks: release, onDelete: remove,
      onCreateInvoice: invoice, onCreatePartialInvoice: partial, onCancel,
    }),
    [t, navigate, advance, release, remove, invoice, partial, onCancel],
  )
}

/**
 * Every step of an order or quote that is not the main action in the bar: the next status and cancelling at the status badge,
 * what it can print with its scanner code, and the rest in "⋯".
 */
export function useSalesOrderSteps(order: SalesOrder, situation: Situation) {
  const { t } = useTranslation('sales')
  const cancel = useSalesOrderCancel(order)
  const context = useStepContext(situation, cancel.runContext.onCancel)
  const { next, pending, busy, advancing } = situation
  const invoiceIsMain = isInvoiceStep(next)
  const partialBeside = next.beside === 'partialInvoice'

  const billing = useMemo(() => invoiceSteps(t, invoiceIsMain, partialBeside, pending), [t, invoiceIsMain, partialBeside, pending])
  const others = useMemo<OrderStep[]>(
    () => [
      { place: 'status', action: createSalesOrderAdvanceStatusAction(t), loading: advancing },
      { place: 'status', action: cancel.action, danger: true },
      ...createSalesOrderPrintActions(t).map((action) => ({ place: 'documents' as const, action })),
      { place: 'more', action: createSalesOrderReleasePicksAction(t) },
      ...createSalesOrderRowActions(t)
        .filter(({ id }) => id === ENTITY_ACTION_IDS.salesOrderDelete)
        .map((action) => ({ place: 'more' as const, action })),
    ],
    [t, advancing, cancel.action],
  )
  const shared = { record: order, context, name: order.order_number, busy }
  const billingActions = useRecordActions('sales_order', { ...shared, steps: billing })
  const otherActions = useRecordActions('sales_order', { ...shared, steps: others })
  // The next status stands at the badge; next to the main button it is offered once more.
  const advanceBeside: PageAction[] = otherActions
    .filter(({ id }) => next.beside === 'advance' && id === ENTITY_ACTION_IDS.salesOrderAdvanceStatus)
    .map((action) => ({ ...action, place: 'beside', disabled: action.disabled || pending }))
  const quoteActions = useSalesQuoteSteps(order, situation.editorBlocked)

  return {
    actions: [...billingActions, ...checkoutEntry(situation), ...handOverEntry(situation), ...advanceBeside, ...otherActions, ...quoteActions],
    documentsExtra: scannerCode(order),
    dialog: cancel.dialog,
  }
}
