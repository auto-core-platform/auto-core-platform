import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'
import { can, canAny } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useDownPayments } from '@/api/down-payments'
import { useInvoice } from '@/api/sales'
import { useSalesOrder } from '@/api/sales-orders'
import type { SalesOrder } from '@/api/types'
import { DownPaymentsCard } from '@/components/down-payments/DownPaymentsCard'
import { RecordPage } from '@/components/page/RecordPage'
import { RecordState } from '@/components/page/RecordState'
import { StatusBadge } from '@/components/status/StatusBadge'
import { RecordTasksCard } from '@/components/tasks/RecordTasksCard'
import { DetailSkeleton } from '@/components/ui/skeleton-presets'
import { canInvoiceSalesOrder, canUpdateSalesOrder } from '@/features/actions/action-role-predicates'
import { isInvoiceCreditEligible } from '@/features/actions/invoice-actions'
import { CounterOrderDialog } from '@/features/counter-parts/CounterOrderDialog'
import { SalesOrderCounterParts } from '@/features/counter-parts/SalesOrderCounterParts'
import { useCounterOrdering, type CounterOrdering } from '@/features/counter-parts/use-counter-ordering'
import { PartSupplyProvider } from '@/features/part-supply/PartSupplyProvider'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { usePageBreadcrumbs } from '@/hooks/usePageBreadcrumbs'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { getErrorStatus } from '@/lib/error-utils'
import { formatDate } from '@/lib/format'
import { useStatusLabel } from '@/lib/i18n/enum-labels'
import { isSalesQuoteStatus } from '@/lib/sales-quote-status'
import { hasInvoiceBalance } from '@/pages/sales/invoice-balance-display'
import {
  SalesOrderItemsCard,
  SalesOrderLinkedOrdersCard,
  SalesOrderNotesCard,
} from './sales-order-detail-sections'
import { isOrderNumberOpen, useSaveOrderNumber } from './customer-order-number'
import { CustomerOrderNumberCard } from './CustomerOrderNumberCard'
import { saveOfUnsavedOrder } from './sales-order-edit-flush'
import { salesOrderMainAction, withCheckout, type Outstanding, type SalesOrderMainAction } from './sales-order-main-action'
import { SalesOrderSupplyContext } from './sales-order-supply-context'
import { salesOrderDisplayStatus, salesQuoteValidUntil } from './sales-quote'
import { SalesOrderCheckoutDialog } from './SalesOrderCheckoutDialog'
import { SalesOrderDeliveryCard } from './SalesOrderDeliveryCard'
import { SalesOrderDeliveryReturnDialog } from './SalesOrderDeliveryReturnDialog'
import { SalesOrderHandOverDialog } from './SalesOrderHandOverDialog'
import { SalesOrderInvoiceCard } from './SalesOrderInvoiceCard'
import { isSalesOrderEditable, SalesOrderLinesEditor, SalesOrderLockedNotice, type LinesBlock } from './SalesOrderLinesEditor'
import { useSalesOrderNotices } from './use-sales-order-notices'
import { SalesOrderParties } from './SalesOrderParties'
import { SalesOrderPickAllButton } from './SalesOrderPickAllButton'
import { SalesOrderSiteBadge } from './SalesOrderSiteBadge'
import { SalesOrderLiveTotals, useSalesOrderMainAction, type SalesOrderTotals } from './SalesOrderTotalsBar'
import { useSalesOrderAdvanceStatusHandler } from './use-sales-order-advance-status-handler'
import { useSalesOrderCheckout } from './use-sales-order-checkout'
import { useSalesOrderSteps } from './use-sales-order-steps'
import { useSalesOrderLinePickHandlers } from './use-sales-order-line-pick-handlers'
import { useSalesLocaleReady, useSalesOrderActions } from './useSalesOrderActions'
import { useSalesOrderDeliveryReturn, type SalesOrderDeliveryReturnStep } from './useSalesOrderDeliveryReturn'
import { useSalesOrderHandOver } from './useSalesOrderHandOver'
import { useSalesOrderInvoiceAfterSave } from './useSalesOrderInvoiceAfterSave'
import { useSalesOrderSupply, type SalesOrderSupply } from './useSalesOrderSupply'

/** A cancelled order or a quote explains itself; the notice is for other locked orders. */
function showsLockedNotice(order: SalesOrder): boolean {
  return !isSalesOrderEditable(order) && order.status !== 'CANCELLED' && !isSalesQuoteStatus(order.status)
}

function useSalesOrderDescription(order: SalesOrder): string {
  const { t } = useTranslation('sales')
  const created = t('orders.detail.createdOn', { date: formatDate(order.createdAt) })
  const validUntil = isSalesQuoteStatus(order.status) ? salesQuoteValidUntil(order) : ''
  if (!validUntil) return created
  return `${created} · ${t('orders.quote.validUntilOn', { date: formatDate(validUntil) })}`
}

type LinesProps = {
  order: SalesOrder
  onBlockedChange: (blocked: LinesBlock | null) => void
  saveSlot: HTMLElement | null
  renderTotals: (totals: SalesOrderTotals) => ReactNode
}

function SalesOrderItemsWithPicking({ order, onBlockedChange, saveSlot, renderTotals }: LinesProps) {
  const access = useAccess()
  const lineHandlers = useSalesOrderLinePickHandlers(order)
  if (canUpdateSalesOrder(access) && isSalesOrderEditable(order)) {
    return (
      <SalesOrderLinesEditor
        key={order.id}
        order={order}
        onBlockedChange={onBlockedChange}
        saveSlot={saveSlot}
        renderTotals={renderTotals}
      />
    )
  }
  return (
    <SalesOrderItemsCard
      order={order}
      {...lineHandlers}
      titleHint={showsLockedNotice(order) ? <SalesOrderLockedNotice order={order} /> : null}
      headerAction={<SalesOrderPickAllButton order={order} />}
      renderTotals={renderTotals}
    />
  )
}

function useOutstanding(order: SalesOrder): Outstanding {
  const access = useAccess()
  const { invoice } = order
  const issued = invoice && isInvoiceCreditEligible(invoice)
  const { data, isError } = useInvoice(issued && can(access, 'invoice.read') ? invoice.id : '')
  // The order is one of many on its collective invoice: what is still open there says nothing about this order.
  if (order.delivery?.invoice) return 'unknown'
  if (!issued) return 'none'
  if (data) return hasInvoiceBalance(data) ? Number(data.outstanding_amount) : 'unknown'
  return isError ? 'failed' : 'unknown'
}

/** The down payment that has to be paid or cancelled before the order can be billed. */
function useOpenDownPayment(orderId: string): { invoiceId: string | null; loading: boolean } {
  const access = useAccess()
  const { data = [], isLoading } = useDownPayments({ salesOrderId: orderId }, can(access, 'invoice.read'))
  return { invoiceId: data.find((payment) => payment.status === 'OPEN')?.invoiceId ?? null, loading: isLoading }
}

/** The one main action of the page, from the state of the order, its parts and its invoice (AUT-4741). */
function useMainAction(
  order: SalesOrder,
  { supply, ordering, outstanding, openDownPayment }: {
    supply: SalesOrderSupply
    ordering: CounterOrdering
    outstanding: Outstanding
    openDownPayment: { invoiceId: string | null; loading: boolean }
  },
) {
  const access = useAccess()
  return salesOrderMainAction({
    status: order.status,
    invoiceStatus: order.invoice?.status ?? null,
    outstanding,
    hasItems: order.items.length > 0,
    loading: openDownPayment.loading || ordering.loading,
    downPaymentOpen: openDownPayment.invoiceId !== null,
    supply: supply.supply.kind,
    handoverOffered: order.handover_offered === true,
    anyInStock: supply.anyInStock,
    orderable: ordering.lines.length > 0,
    may: {
      update: canUpdateSalesOrder(access),
      invoice: canInvoiceSalesOrder(access),
      purchase: ordering.mayOrder,
      openSupplierOrder: can(access, 'purchase.order.read') && supply.preparedOrderId !== null,
      takePayment: canAny(access, ['invoice.settlement.record', 'invoice.transfer.record', 'cash_register.payment.take']),
    },
  })
}

/** The button keeps its place until the supplier order opens, although the order is confirmed before that. */
const CONFIRMING: SalesOrderMainAction = { main: 'confirmAndOrder', beside: null, reason: null }

/** Confirms the draft first: only a confirmed order has parts to buy. */
function useConfirmAndOrder(order: SalesOrder, ordering: CounterOrdering) {
  const onAdvanceStatus = useSalesOrderAdvanceStatusHandler()
  const [running, setRunning] = useState(false)
  const during = async (work: () => Promise<void>) => {
    setRunning(true)
    try {
      await work()
    } finally {
      setRunning(false)
    }
  }
  // The preparation also runs on its own, after the credit limit dialog.
  const prepare = () => during(ordering.openWithFreshDemand)
  return { running, run: () => void during(() => onAdvanceStatus(order.id, 'CONFIRMED', prepare)) }
}

/** The step the page offers now, with "Kassieren" and the running confirmation taken into account, and what its button needs. */
function useNextStep(
  order: SalesOrder,
  { supply, ordering, pending }: { supply: SalesOrderSupply; ordering: CounterOrdering; pending: boolean },
) {
  const outstanding = useOutstanding(order)
  const openDownPayment = useOpenDownPayment(order.id)
  const step = useMainAction(order, { supply, ordering, outstanding, openDownPayment })
  const confirmAndOrder = useConfirmAndOrder(order, ordering)
  const checkout = useSalesOrderCheckout(order, pending)
  const next = confirmAndOrder.running ? CONFIRMING : withCheckout(step, checkout)
  return { next, checkout, confirmAndOrder, outstanding, openDownPaymentId: openDownPayment.invoiceId }
}

/** Number, status and dates of the order in the title line. */
function useSalesOrderTitle(order: SalesOrder) {
  const { t } = useTranslation('sales')
  const displayStatus = salesOrderDisplayStatus(order)
  const status = useStatusLabel(displayStatus)
  const description = useSalesOrderDescription(order)
  return {
    back: { to: APP_ROUTE_PATHS.salesOrders, label: t('orders.detail.backAria') },
    title: order.order_number,
    status: <StatusBadge status={displayStatus} />,
    statusLabel: t('orders.detail.changeStatus', { status }),
    badges: (
      <>
        <SalesOrderSiteBadge siteId={order.site_id} />
        <span className="text-sm text-muted-foreground">{description}</span>
      </>
    ),
  }
}

/** Beside the lines: parts, payment, notes, tasks, a card each. What is empty takes one line at most. */
function useSalesOrderSide(
  order: SalesOrder,
  { ordering, orderIsMain, deliveryReturn }: { ordering: CounterOrdering; orderIsMain: boolean; deliveryReturn: SalesOrderDeliveryReturnStep },
): ReactNode[] {
  const access = useAccess()
  const { saveNotes } = useSalesOrderActions()
  const saveOrderNumber = useSaveOrderNumber(order.id)
  const isQuote = isSalesQuoteStatus(order.status)
  return [
    isQuote ? null : <SalesOrderCounterParts orderId={order.id} ordering={ordering} orderIsMainAction={orderIsMain} />,
    order.delivery ? <SalesOrderDeliveryCard delivery={order.delivery} deliveryReturn={deliveryReturn} /> : null,
    order.invoice ? <SalesOrderInvoiceCard orderId={order.id} invoice={order.invoice} /> : null,
    isQuote ? null : (
      <DownPaymentsCard
        compact
        source={{ salesOrderId: order.id }}
        canRequest={!['INVOICED', 'DELIVERED', 'CANCELLED'].includes(order.status)}
      />
    ),
    <SalesOrderLinkedOrdersCard order={order} />,
    <CustomerOrderNumberCard
      value={order.payer_order_number}
      readOnly={!canUpdateSalesOrder(access) || !isOrderNumberOpen(order)}
      onSave={saveOrderNumber}
    />,
    <SalesOrderNotesCard
      notes={order.notes}
      readOnly={order.status === 'INVOICED' || !canUpdateSalesOrder(access)}
      onSave={(next) => saveNotes(order, next)}
    />,
    <RecordTasksCard compact type="sales_order" id={order.id} />,
  ]
}

function SalesOrderDetailBody({ order }: { order: SalesOrder }) {
  const { t } = useTranslation('sales')
  const { createInvoice, advancing, busy } = useSalesOrderActions()
  const { linesBlock, setLinesBlock, createInvoiceAfterSave, createPartialInvoiceAfterSave } =
    useSalesOrderInvoiceAfterSave(createInvoice)
  // The line editor knows the save state; it draws it at its place in the title line.
  const [saveSlot, setSaveSlot] = useState<HTMLElement | null>(null)
  const isQuote = isSalesQuoteStatus(order.status)
  const editorBlocked = linesBlock !== null
  const pending = busy || editorBlocked
  const supply = useSalesOrderSupply(order)
  const ordering = useCounterOrdering(order.id, !isQuote)
  const { next, checkout, confirmAndOrder, outstanding, openDownPaymentId } = useNextStep(order, { supply, ordering, pending })

  const running = busy || confirmAndOrder.running
  const handOver = useSalesOrderHandOver(order, pending || running)
  const deliveryReturn = useSalesOrderDeliveryReturn(order, pending || running)

  const mainAction = useSalesOrderMainAction(order, {
    next,
    checkout,
    handOver,
    supply: supply.supply,
    preparedOrderId: supply.preparedOrderId,
    openDownPaymentId,
    pending,
    linesBlock,
    confirming: confirmAndOrder.running,
    onCreateInvoice: createInvoiceAfterSave,
    onOrderParts: ordering.openDialog,
    onConfirmAndOrder: confirmAndOrder.run,
  })
  const renderTotals = (totals: SalesOrderTotals) => <SalesOrderLiveTotals order={order} totals={totals} outstanding={outstanding} />

  const { dialog, ...steps } = useSalesOrderSteps(order, {
    next,
    checkout,
    handOver,
    pending,
    busy: running,
    advancing,
    editorBlocked,
    onCreateInvoice: createInvoiceAfterSave,
    onCreatePartialInvoice: createPartialInvoiceAfterSave,
  })
  const title = useSalesOrderTitle(order)
  const notices = useSalesOrderNotices(order, supply)
  const side = useSalesOrderSide(order, {
    ordering,
    orderIsMain: next.main === 'orderParts' || next.main === 'confirmAndOrder',
    deliveryReturn,
  })

  return (
    <SalesOrderSupplyContext.Provider value={supply.lines}>
      <RecordPage
        {...title}
        {...steps}
        saveState={<div ref={setSaveSlot} className="contents" />}
        factsBar={<SalesOrderParties order={order} />}
        notices={notices}
        sideLabel={t('orders.detail.asideAria')}
        side={side}
        totals="live"
        mainAction={mainAction}
        unsaved={() => saveOfUnsavedOrder(order.id)}
      >
        <SalesOrderItemsWithPicking
          order={order}
          onBlockedChange={setLinesBlock}
          saveSlot={saveSlot}
          renderTotals={renderTotals}
        />
      </RecordPage>
      <CounterOrderDialog lines={ordering.lines} open={ordering.open} onOpenChange={ordering.setOpen} />
      <SalesOrderCheckoutDialog order={order} checkout={checkout} />
      <SalesOrderHandOverDialog handOver={handOver} />
      <SalesOrderDeliveryReturnDialog deliveryReturn={deliveryReturn} />
      {dialog}
    </SalesOrderSupplyContext.Provider>
  )
}

/** A server error carries only a generic reason: the page says instead that the order could not be loaded. */
function loadError(error: unknown): unknown {
  return (getErrorStatus(error) ?? 0) >= 500 ? new Error() : error
}

export default function SalesOrderDetail() {
  const { t } = useTranslation('sales')
  const salesLocaleReady = useSalesLocaleReady()
  const { id } = useParams<{ id: string }>()
  const { data: order, isLoading, isPending, error, refetch, isFetching } = useSalesOrder(id!, { live: true })
  useDocumentTitle(order?.order_number)
  usePageBreadcrumbs({
    listPath: APP_ROUTE_PATHS.salesOrders,
    currentLabel: order?.order_number ?? t('orders.detail.breadcrumbFallback'),
  })

  if (!salesLocaleReady) {
    return <DetailSkeleton />
  }
  if (isLoading) {
    return <DetailSkeleton label={t('orders.detail.loading')} />
  }
  return (
    <RecordState
      query={{ data: order, isPending, isFetching, error: loadError(error), refetch }}
      back={{ to: APP_ROUTE_PATHS.salesOrders, label: t('orders.detail.backAria') }}
      notFound={t('orders.detail.notFound')}
      failed={t('orders.detail.loadFailed')}
    >
      {(loaded) => (
        <PartSupplyProvider kind="sales" orderId={loaded.id}>
          <SalesOrderDetailBody key={loaded.id} order={loaded} />
        </PartSupplyProvider>
      )}
    </RecordState>
  )
}
