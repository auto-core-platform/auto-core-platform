import { useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link, useParams } from 'react-router-dom'
import { can, canAny } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useDownPayments } from '@/api/down-payments'
import { useInvoice } from '@/api/sales'
import { useSalesOrder } from '@/api/sales-orders'
import type { SalesOrder } from '@/api/types'
import { DocumentPageLayout } from '@/components/document/DocumentPageLayout'
import { DownPaymentsCard } from '@/components/down-payments/DownPaymentsCard'
import { PageHeader } from '@/components/layout/PageHeader'
import { RecordTasksCard } from '@/components/tasks/RecordTasksCard'
import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription } from '@/components/ui/empty'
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
import { formatDate } from '@/lib/format'
import { isSalesQuoteStatus } from '@/lib/sales-quote-status'
import { hasInvoiceBalance } from '@/pages/sales/invoice-balance-display'
import {
  SalesOrderItemsCard,
  SalesOrderLinkedOrdersCard,
  SalesOrderNotesCard,
} from './sales-order-detail-sections'
import { salesOrderMainAction, withCheckout, type Outstanding, type SalesOrderMainAction } from './sales-order-main-action'
import { SalesOrderSupplyContext } from './sales-order-supply-context'
import { salesQuoteValidUntil } from './sales-quote'
import { SalesOrderCheckoutDialog } from './SalesOrderCheckoutDialog'
import { SalesOrderHeaderActions, SalesOrderStatusMenu } from './SalesOrderHeaderActions'
import { SalesOrderInvoiceCard } from './SalesOrderInvoiceCard'
import { isSalesOrderEditable, SalesOrderLinesEditor, SalesOrderLockedNotice } from './SalesOrderLinesEditor'
import { SalesOrderNotices } from './SalesOrderNotices'
import { SalesOrderParties } from './SalesOrderParties'
import { SalesOrderPickAllButton } from './SalesOrderPickAllButton'
import { SalesOrderSiteBadge } from './SalesOrderSiteBadge'
import { SalesOrderTotalsBar, type SalesOrderTotals } from './SalesOrderTotalsBar'
import { SalesQuoteActions } from './SalesQuoteActions'
import { useSalesOrderAdvanceStatusHandler } from './use-sales-order-advance-status-handler'
import { useSalesOrderCheckout } from './use-sales-order-checkout'
import { useSalesOrderLinePickHandlers } from './use-sales-order-line-pick-handlers'
import { useSalesLocaleReady, useSalesOrderActions } from './useSalesOrderActions'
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
  onBlockedChange: (blocked: boolean) => void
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

function SalesOrderHeader({ order, actions }: { order: SalesOrder; actions: ReactNode }) {
  const { t } = useTranslation('sales')
  const description = useSalesOrderDescription(order)
  return (
    <PageHeader
      record
      className="mb-0"
      leading={
        <Button variant="ghost" size="icon" className="max-sm:min-h-11 max-sm:min-w-11" asChild>
          <Link to="/sales-orders" aria-label={t('orders.detail.backAria')}>
            <ArrowLeft className="h-4 w-4" />
          </Link>
        </Button>
      }
      title={order.order_number}
      badge={
        <>
          <SalesOrderStatusMenu order={order} />
          <SalesOrderSiteBadge siteId={order.site_id} />
          <span className="text-sm text-muted-foreground">{description}</span>
        </>
      }
      actions={actions}
    />
  )
}

/** Beside the lines: parts, payment, notes, tasks. What is empty takes one line at most. */
function SalesOrderAside({ order, ordering, orderIsMain }: { order: SalesOrder; ordering: CounterOrdering; orderIsMain: boolean }) {
  const access = useAccess()
  const { saveNotes } = useSalesOrderActions()
  const isQuote = isSalesQuoteStatus(order.status)
  return (
    <>
      {isQuote ? null : <SalesOrderCounterParts orderId={order.id} ordering={ordering} orderIsMainAction={orderIsMain} />}
      {order.invoice ? <SalesOrderInvoiceCard orderId={order.id} invoice={order.invoice} /> : null}
      {isQuote ? null : (
        <DownPaymentsCard
          compact
          source={{ salesOrderId: order.id }}
          canRequest={order.status !== 'INVOICED' && order.status !== 'CANCELLED'}
        />
      )}
      <SalesOrderLinkedOrdersCard order={order} />
      <SalesOrderNotesCard
        notes={order.notes}
        readOnly={order.status === 'INVOICED' || !canUpdateSalesOrder(access)}
        onSave={(next) => saveNotes(order, next)}
      />
      <RecordTasksCard compact type="sales_order" id={order.id} />
    </>
  )
}

function SalesOrderDetailBody({ order }: { order: SalesOrder }) {
  const { t } = useTranslation('sales')
  const { createInvoice, handingOffInvoice } = useSalesOrderActions()
  const { editorBlocked, setEditorBlocked, createInvoiceAfterSave, createPartialInvoiceAfterSave } =
    useSalesOrderInvoiceAfterSave(createInvoice)
  // The line editor knows the live totals and the save state; it draws them at their place on the page.
  const [saveSlot, setSaveSlot] = useState<HTMLElement | null>(null)
  const [totalsSlot, setTotalsSlot] = useState<HTMLElement | null>(null)
  const isQuote = isSalesQuoteStatus(order.status)
  const pending = handingOffInvoice || editorBlocked
  const supply = useSalesOrderSupply(order)
  const ordering = useCounterOrdering(order.id, !isQuote)
  const { next, checkout, confirmAndOrder, outstanding, openDownPaymentId } = useNextStep(order, { supply, ordering, pending })

  const renderTotals = (totals: SalesOrderTotals) =>
    totalsSlot
      ? createPortal(
          <SalesOrderTotalsBar
            order={order}
            totals={totals}
            actions={{
              next,
              checkout,
              supply: supply.supply,
              outstanding,
              preparedOrderId: supply.preparedOrderId,
              openDownPaymentId,
              pending,
              confirming: confirmAndOrder.running,
              onCreateInvoice: createInvoiceAfterSave,
              onCreatePartialInvoice: createPartialInvoiceAfterSave,
              onOrderParts: ordering.openDialog,
              onConfirmAndOrder: confirmAndOrder.run,
            }}
          />,
          totalsSlot,
        )
      : null

  return (
    <SalesOrderSupplyContext.Provider value={supply.lines}>
      <DocumentPageLayout
        wideMain
        // Flush with the end of the window, so the bar stays at the same place with one line and with twenty.
        className="-mb-4 md:-mb-6 md:gap-3 md:min-h-[calc(100svh-6.75rem)]"
        header={
          <SalesOrderHeader
            order={order}
            actions={
              <>
                <div ref={setSaveSlot} className="contents" />
                {isQuote ? (
                  <SalesQuoteActions order={order} editorBlocked={editorBlocked} />
                ) : (
                  <SalesOrderHeaderActions
                    order={order}
                    next={next}
                    checkout={checkout}
                    pending={pending}
                    onCreateInvoice={createInvoiceAfterSave}
                    onCreatePartialInvoice={createPartialInvoiceAfterSave}
                  />
                )}
              </>
            }
          />
        }
        facts={<SalesOrderParties order={order} />}
        notices={<SalesOrderNotices order={order} supply={supply} />}
        asideLabel={t('orders.detail.asideAria')}
        aside={
          <SalesOrderAside
            order={order}
            ordering={ordering}
            orderIsMain={next.main === 'orderParts' || next.main === 'confirmAndOrder'}
          />
        }
        // `contents`: the bar sticks to the page, not to this element.
        footer={<div ref={setTotalsSlot} className="contents" />}
      >
        <SalesOrderItemsWithPicking
          order={order}
          onBlockedChange={setEditorBlocked}
          saveSlot={saveSlot}
          renderTotals={renderTotals}
        />
      </DocumentPageLayout>
      <CounterOrderDialog lines={ordering.lines} open={ordering.open} onOpenChange={ordering.setOpen} />
      <SalesOrderCheckoutDialog order={order} checkout={checkout} />
    </SalesOrderSupplyContext.Provider>
  )
}

export default function SalesOrderDetail() {
  const { t } = useTranslation('sales')
  const salesLocaleReady = useSalesLocaleReady()
  const { id } = useParams<{ id: string }>()
  const { data: order, isLoading } = useSalesOrder(id!, { live: true })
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
  if (!order) {
    return (
      <Empty>
        <EmptyDescription>{t('orders.detail.notFound')}</EmptyDescription>
      </Empty>
    )
  }
  return (
    <PartSupplyProvider kind="sales" orderId={order.id}>
      <SalesOrderDetailBody key={order.id} order={order} />
    </PartSupplyProvider>
  )
}
