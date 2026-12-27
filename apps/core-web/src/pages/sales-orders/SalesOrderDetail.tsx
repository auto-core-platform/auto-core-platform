import { PartSupplyProvider } from '@/features/part-supply/PartSupplyProvider'
import { PartSupplyLoadError } from '@/features/part-supply/PartSupplyLoadError'
import { useParams, Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { useSalesOrder } from '@/api/sales-orders'
import { Button } from '@/components/ui/button'
import { formatDate } from '@/lib/format'
import { ArrowLeft } from 'lucide-react'
import { StatusBadge } from '@/components/status/StatusBadge'
import type { SalesOrder } from '@/api/types'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { usePageBreadcrumbs } from '@/hooks/usePageBreadcrumbs'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { DetailSkeleton } from '@/components/ui/skeleton-presets'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { PageHeader } from '@/components/layout/PageHeader'
import { DocumentPageLayout } from '@/components/document/DocumentPageLayout'
import { SalesOrderHeaderActions } from './SalesOrderHeaderActions'
import { SalesOrderParties } from './SalesOrderParties'
import { SalesQuoteActions } from './SalesQuoteActions'
import { isSalesQuoteStatus } from '@/lib/sales-quote-status'
import { salesOrderDisplayStatus, salesQuoteValidUntil } from './sales-quote'
import {
  hasLinkedOrders,
  SalesOrderCancelledCard,
  SalesOrderItemsCard,
  SalesOrderLinkedOrdersCard,
  SalesOrderNotesCard,
  SalesOrderScannerCard,
} from './sales-order-detail-sections'
import { SalesOrderInvoiceCard } from './SalesOrderInvoiceCard'
import { SalesOrderShortageAlert } from './SalesOrderShortageAlert'
import { SalesOrderCounterParts } from '@/features/counter-parts/SalesOrderCounterParts'
import {
  isSalesOrderEditable,
  SalesOrderLinesEditor,
  SalesOrderLockedNotice,
} from './SalesOrderLinesEditor'
import { SalesOrderSiteBadge } from './SalesOrderSiteBadge'
import { DownPaymentsCard } from '@/components/down-payments/DownPaymentsCard'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createSalesOrderPartialInvoiceAction } from '@/features/actions/sales-order-row-actions'
import { canUpdateSalesOrder } from '@/features/actions/action-role-predicates'
import { useSalesLocaleReady, useSalesOrderActions } from './useSalesOrderActions'
import { useSalesOrderInvoiceAfterSave } from './useSalesOrderInvoiceAfterSave'
import { SalesOrderPickAllButton } from './SalesOrderPickAllButton'
import { useSalesOrderLinePickHandlers } from './use-sales-order-line-pick-handlers'
import { RecordTasksCard } from '@/components/tasks/RecordTasksCard'

function SalesOrderPartialInvoiceButton({
  order,
  pending,
  onCreate,
}: {
  order: SalesOrder
  pending: boolean
  onCreate: (order: SalesOrder) => void
}) {
  const { t } = useTranslation('sales')
  const navigate = useNavigate()
  const access = useAccess()

  return (
    <RegistryActionButton
      action={createSalesOrderPartialInvoiceAction(t)}
      record={order}
      runContext={{ navigate, onCreatePartialInvoice: onCreate }}
      access={access}
      variant="outline"
      className="shrink-0 max-sm:min-h-11"
      disabled={pending}
      aria-busy={pending}
    />
  )
}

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

function SalesOrderItemsWithPicking({
  order,
  onBlockedChange,
}: {
  order: SalesOrder
  onBlockedChange: (blocked: boolean) => void
}) {
  const access = useAccess()
  const lineHandlers = useSalesOrderLinePickHandlers(order)
  if (canUpdateSalesOrder(access) && isSalesOrderEditable(order)) {
    return <SalesOrderLinesEditor key={order.id} order={order} onBlockedChange={onBlockedChange} />
  }
  return (
    <SalesOrderItemsCard
      order={order}
      {...lineHandlers}
      titleHint={showsLockedNotice(order) ? <SalesOrderLockedNotice order={order} /> : null}
      headerAction={<SalesOrderPickAllButton order={order} />}
    />
  )
}

function SalesOrderDetailBody({ order }: { order: SalesOrder }) {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const { createInvoice, saveNotes, handingOffInvoice } = useSalesOrderActions()
  const { editorBlocked, setEditorBlocked, createInvoiceAfterSave, createPartialInvoiceAfterSave } =
    useSalesOrderInvoiceAfterSave(createInvoice)
  const isQuote = isSalesQuoteStatus(order.status)
  const description = useSalesOrderDescription(order)
  const invoicePending = handingOffInvoice || editorBlocked
  // Notes and scanner code alone are not worth a column: the lines get the full width and both follow below.
  const besideLines = Boolean(order.invoice) || hasLinkedOrders(order)
  const notesAndCode = (
    <>
      <SalesOrderNotesCard
        notes={order.notes}
        readOnly={order.status === 'INVOICED' || !canUpdateSalesOrder(access)}
        onSave={(next) => saveNotes(order, next)}
      />
      <SalesOrderScannerCard order={order} />
    </>
  )

  return (
    <DocumentPageLayout
      wideMain
      header={
        <PageHeader
          className="mb-0"
          leading={
            <Button variant="ghost" size="icon" className="max-sm:min-h-11 max-sm:min-w-11" asChild>
              <Link to="/sales-orders" aria-label={t('orders.detail.backAria')}>
                <ArrowLeft className="h-4 w-4" />
              </Link>
            </Button>
          }
          title={
            <span className="flex flex-wrap items-center gap-3">
              {order.order_number}
              <StatusBadge status={salesOrderDisplayStatus(order)} />
              <SalesOrderSiteBadge siteId={order.site_id} />
            </span>
          }
          description={description}
          actions={
            isQuote ? (
              <SalesQuoteActions order={order} editorBlocked={editorBlocked} />
            ) : (
              <SalesOrderHeaderActions order={order} pending={invoicePending} onCreateInvoice={createInvoiceAfterSave} />
            )
          }
        />
      }
      facts={<SalesOrderParties order={order} />}
      notices={
        <>
          <SalesOrderCancelledCard order={order} />
          {!isQuote && (
            <>
              <SalesOrderShortageAlert
                order={order}
                action={
                  <SalesOrderPartialInvoiceButton order={order} pending={invoicePending} onCreate={createPartialInvoiceAfterSave} />
                }
              />
              <SalesOrderCounterParts orderId={order.id} />
            </>
          )}
        </>
      }
      asideLabel={t('orders.detail.asideAria')}
      aside={
        besideLines ? (
          <>
            {order.invoice && <SalesOrderInvoiceCard orderId={order.id} invoice={order.invoice} />}
            <SalesOrderLinkedOrdersCard order={order} />
            {notesAndCode}
          </>
        ) : undefined
      }
      below={
        <>
          {besideLines ? null : (
            <div className="grid items-start gap-4 sm:grid-cols-[minmax(0,1fr)_16.5rem]" data-testid="sales-order-notes-row">
              {notesAndCode}
            </div>
          )}
          {!isQuote && (
            <DownPaymentsCard
              source={{ salesOrderId: order.id }}
              canRequest={order.status !== 'INVOICED' && order.status !== 'CANCELLED'}
            />
          )}
          <RecordTasksCard type="sales_order" id={order.id} />
        </>
      }
    >
      <PartSupplyProvider kind="sales" orderId={order.id}>
        <PartSupplyLoadError />
        <SalesOrderItemsWithPicking order={order} onBlockedChange={setEditorBlocked} />
      </PartSupplyProvider>
    </DocumentPageLayout>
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
  return <SalesOrderDetailBody order={order} />
}
