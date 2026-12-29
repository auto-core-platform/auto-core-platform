import { useMemo } from 'react'
import { useIsMutating } from '@tanstack/react-query'
import type { TFunction } from 'i18next'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ADVANCE_STATUS_MUTATION_KEY } from '@/api/sales-orders'
import { useAccess } from '@/access/use-access'
import type { SalesOrder } from '@/api/types'
import { menuEntry } from '@/components/document/DocumentMoreMenu'
import { useRecordActions, type PageAction, type PageStep } from '@/components/page/page-actions'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from '@/features/actions/entity-action'
import { createSalesOrderPrintActions } from '@/features/actions/sales-order-print-actions'
import {
  createSalesOrderAdvanceStatusAction,
  createSalesOrderInvoiceAction,
  createSalesOrderPartialInvoiceAction,
  createSalesOrderReleasePicksAction,
  createSalesOrderRowActions,
  type SalesOrderRowActionContext,
} from '@/features/actions/sales-order-row-actions'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { useStableRun } from '@/features/actions/use-stable-run'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { isSalesQuoteStatus } from '@/lib/sales-quote-status'
import type { SalesOrderMainAction } from './sales-order-main-action'
import { SalesOrderScannerCode } from './SalesOrderScannerCode'
import type { SalesOrderCheckoutStep } from './use-sales-order-checkout'
import { useSalesOrderAdvanceStatusHandler } from './use-sales-order-advance-status-handler'
import { useSalesQuoteSteps } from './use-sales-quote-steps'
import { useSalesOrderCancel } from './useSalesOrderCancel'
import { useSalesOrderDeleteHandler } from './use-sales-order-delete-handler'
import { useSalesOrderReleasePicksHandler } from './use-sales-order-release-picks-handler'

const NO_STEPS: EntityActionDefinition<SalesOrder, SalesOrderRowActionContext>[] = []
const NO_IDS: string[] = []
/** The bar runs them, so they are no steps here; Cmd+K knows them from the list of orders. */
const INVOICE_IDS = [ENTITY_ACTION_IDS.salesOrderCreateInvoice, ENTITY_ACTION_IDS.salesOrderCreatePartialInvoice]

type OrderStep = PageStep<SalesOrder, SalesOrderRowActionContext>

type Situation = {
  /** What the bar at the end of the page offers already. */
  next: SalesOrderMainAction
  checkout: SalesOrderCheckoutStep
  /** The lines are being saved or are not valid: nothing is billed from this state. */
  pending: boolean
  /** The invoice is being created. */
  invoicing: boolean
  /** Only the lines: a quote cannot go out from this state. */
  editorBlocked: boolean
  onCreateInvoice: (order: SalesOrder) => void
  onCreatePartialInvoice: (order: SalesOrder) => void
}

const isInvoiceStep = ({ main }: SalesOrderMainAction) => main === 'createInvoice' || main === 'openInvoiceDraft'

/** Billing, as far as the bar does not offer it; its second button has no room on a phone, so it stands here too. */
function invoiceSteps(t: TFunction<'sales'>, invoiceIsMain: boolean, partialBeside: boolean, pending: boolean): OrderStep[] {
  return [
    ...(invoiceIsMain ? [] : [{ place: 'more' as const, action: createSalesOrderInvoiceAction(t), pending }]),
    ...(partialBeside ? [{ place: 'more' as const, action: createSalesOrderPartialInvoiceAction(t), pending }] : []),
  ]
}

/** "Kassieren" beside the main action. The page offers it in Cmd+K itself (`useSalesOrderCheckout`). */
function checkoutEntry({ next, checkout, pending }: Situation): PageAction[] {
  if (next.beside !== 'checkout') return []
  const disabled = pending || checkout.reason !== null
  return menuEntry(checkout.action, checkout.record, checkout.context, checkout.access, { disabled }).map((entry) => ({ ...entry, place: 'more' }))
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
  const advancing = useIsMutating({ mutationKey: ADVANCE_STATUS_MUTATION_KEY }) > 0
  const { next, pending } = situation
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
  const shared = { record: order, context, name: order.order_number, busy: situation.invoicing || advancing }
  usePublishCurrentRecordActions('sales_order', order, NO_STEPS, context, useAccess(), order.order_number, situation.invoicing ? INVOICE_IDS : NO_IDS)
  const billingActions = useRecordActions('sales_order', { ...shared, steps: billing })
  const otherActions = useRecordActions('sales_order', { ...shared, steps: others })
  const quoteActions = useSalesQuoteSteps(order, situation.editorBlocked)

  return {
    actions: [...billingActions, ...checkoutEntry(situation), ...otherActions, ...quoteActions],
    documentsExtra: scannerCode(order),
    dialog: cancel.dialog,
  }
}
