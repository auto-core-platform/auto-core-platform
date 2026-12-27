import { useMemo } from 'react'
import { PartSupplyProvider } from '@/features/part-supply/PartSupplyProvider'
import { PartSupplyLoadError } from '@/features/part-supply/PartSupplyLoadError'
import { useIsMutating } from '@tanstack/react-query'
import { useParams, Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { ADVANCE_STATUS_MUTATION_KEY, PICK_SALES_ORDER_MUTATION_KEY, useSalesOrder } from '@/api/sales-orders'
import { Button } from '@/components/ui/button'
import { formatDate } from '@/lib/format'
import { ArrowLeft, CheckCircle2 } from 'lucide-react'
import { StatusBadge } from '@/components/status/StatusBadge'
import type { SalesOrder } from '@/api/types'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { usePageBreadcrumbs } from '@/hooks/usePageBreadcrumbs'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { DetailSkeleton } from '@/components/ui/skeleton-presets'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { PageHeader } from '@/components/layout/PageHeader'
import { SalesOrderCancelControl } from './SalesOrderCancelControl'
import {
  SalesOrderCancelledCard,
  SalesOrderCustomerCard,
  SalesOrderInvoiceCard,
  SalesOrderItemsCard,
  SalesOrderNotesCard,
  SalesOrderScannerCard,
  SalesOrderVehicleCard,
} from './sales-order-detail-sections'
import { SalesOrderShortageAlert } from './SalesOrderShortageAlert'
import { SalesOrderCounterParts } from '@/features/counter-parts/SalesOrderCounterParts'
import {
  isSalesOrderEditable,
  SalesOrderLinesEditor,
  SalesOrderLockedNotice,
} from './SalesOrderLinesEditor'
import { SalesOrderSiteBadge } from './SalesOrderSiteBadge'
import { openInvoiceLabelKey } from './sales-order-invoice-link'
import { isCustomerBlocked } from '@/components/customers/CustomerBlockBadge'
import { DownPaymentsCard } from '@/components/down-payments/DownPaymentsCard'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import {
  createSalesOrderAdvanceStatusAction,
  createSalesOrderInvoiceAction,
  isSalesOrderInvoiceBlockedByNoItems,
  createSalesOrderPickAction,
  createSalesOrderReleasePicksAction,
  createSalesOrderRowActions,
} from '@/features/actions/sales-order-row-actions'
import { canUpdateSalesOrder, isSalesOrderIssued } from '@/features/actions/action-role-predicates'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useSalesLocaleReady, useSalesOrderActions } from './useSalesOrderActions'
import { useSalesOrderInvoiceAfterSave } from './useSalesOrderInvoiceAfterSave'
import { useSalesOrderDeleteHandler } from './use-sales-order-delete-handler'
import { useSalesOrderAdvanceStatusHandler } from './use-sales-order-advance-status-handler'
import { useSalesOrderPickHandler } from './use-sales-order-pick-handler'
import { useSalesOrderReleasePicksHandler } from './use-sales-order-release-picks-handler'
import { RecordTasksCard } from '@/components/tasks/RecordTasksCard'

/** Top-right header actions: create the invoice draft, or the disabled "invoiced" marker. */
export function SalesOrderHeaderActions({
  order,
  onCreateInvoice,
  pending = false,
}: {
  order: SalesOrder
  onCreateInvoice: (order: SalesOrder) => void
  pending?: boolean
}) {
  const { t } = useTranslation('sales')

  const navigate = useNavigate()
  const access = useAccess()

  if (order.status === 'INVOICED') {
    return (
      <Button variant="outline" size="lg" className="gap-2 max-sm:min-h-11" disabled>
        <CheckCircle2 className="h-4 w-4 text-success" /> {t('orders.detail.invoiced')}
      </Button>
    )
  }

  // The invoice draft stays possible; issuing it is what the block refuses (AUT-3361).
  const blocked = isCustomerBlocked(order.customer.block_level)

  return (
    <div className="flex flex-col items-end gap-1">
    <RegistryActionButton
      action={createSalesOrderInvoiceAction(t)}
      label={order.invoice ? t(openInvoiceLabelKey(order.invoice)) : undefined}
      record={order}
      runContext={{ navigate, onCreateInvoice }}
      access={access}
      variant="default"
      size="lg"
      className="gap-2 max-sm:min-h-11"
      disabled={pending}
      aria-busy={pending}
      aria-describedby={blocked ? 'create-invoice-block-hint' : undefined}
    />
    {blocked ? (
      <p id="create-invoice-block-hint" className="text-xs text-destructive" data-testid="create-invoice-block-hint">
        {t('orders.detail.createInvoiceBlocked')}
      </p>
    ) : null}
    {isSalesOrderInvoiceBlockedByNoItems(order) ? (
      <p className="text-xs text-muted-foreground" data-testid="create-invoice-no-items-hint">
        {t('orders.detail.createInvoiceNoItems')}
      </p>
    ) : null}
    </div>
  )
}

function SalesOrderDeleteHeaderButton({ order }: { order: SalesOrder }) {
  const { t } = useTranslation('sales')
  const navigate = useNavigate()
  const access = useAccess()
  const handleDelete = useSalesOrderDeleteHandler({
    onDeleted: () => navigate(APP_ROUTE_PATHS.salesOrders),
  })
  const deleteAction = useMemo(
    () => createSalesOrderRowActions(t).find((action) => action.id === ENTITY_ACTION_IDS.salesOrderDelete)!,
    [t],
  )
  const runContext = useMemo(
    () => ({ navigate, onDelete: handleDelete, t }),
    [handleDelete, navigate, t],
  )

  return (
    <RegistryActionButton
      action={deleteAction}
      record={order}
      runContext={runContext}
      access={access}
      className="max-sm:min-h-11"
    />
  )
}

/** Line actions of the read-only lines: picking stays open with an invoice draft, until it is issued. */
function useSalesOrderLinePickHandlers(order: SalesOrder) {
  const access = useAccess()
  const releasePicks = useSalesOrderReleasePicksHandler()
  const pickLine = useSalesOrderPickHandler()
  const canRelease = order.status !== 'INVOICED' && order.status !== 'CANCELLED' && canUpdateSalesOrder(access)
  return {
    onReleaseLine: canRelease ? (itemId: string) => releasePicks(order.id, itemId) : undefined,
    onPickLine: canRelease && !isSalesOrderIssued(order) ? (itemId: string) => pickLine(order.id, itemId) : undefined,
  }
}

function SalesOrderItemsWithPicking({
  order,
  onBlockedChange,
}: {
  order: SalesOrder
  onBlockedChange: (blocked: boolean) => void
}) {
  const access = useAccess()
  const cancelled = order.status === 'CANCELLED'
  const lineHandlers = useSalesOrderLinePickHandlers(order)
  if (canUpdateSalesOrder(access) && isSalesOrderEditable(order)) {
    return <SalesOrderLinesEditor key={order.id} order={order} onBlockedChange={onBlockedChange} />
  }
  return (
    <div className="space-y-2">
      {!isSalesOrderEditable(order) && !cancelled && <SalesOrderLockedNotice />}
      <SalesOrderItemsCard order={order} {...lineHandlers} />
    </div>
  )
}

function SalesOrderReleasePicksHeaderButton({ order }: { order: SalesOrder }) {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const onReleasePicks = useSalesOrderReleasePicksHandler()
  const action = useMemo(() => createSalesOrderReleasePicksAction(t), [t])
  const runContext = useMemo(() => ({ onReleasePicks: (orderId: string) => onReleasePicks(orderId) }), [onReleasePicks])

  return (
    <RegistryActionButton
      action={action}
      record={order}
      runContext={runContext}
      access={access}
      variant="outline"
      size="lg"
      className="gap-2 max-sm:min-h-11"
    />
  )
}

function SalesOrderPickHeaderButton({ order }: { order: SalesOrder }) {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const onPick = useSalesOrderPickHandler()
  const pending = useIsMutating({ mutationKey: PICK_SALES_ORDER_MUTATION_KEY }) > 0
  const action = useMemo(() => createSalesOrderPickAction(t), [t])
  const runContext = useMemo(() => ({ onPick: (orderId: string) => onPick(orderId) }), [onPick])

  return (
    <RegistryActionButton
      action={action}
      loading={pending}
      record={order}
      runContext={runContext}
      access={access}
      variant="outline"
      size="lg"
      className="gap-2 max-sm:min-h-11"
    />
  )
}

function SalesOrderAdvanceStatusHeaderButton({ order }: { order: SalesOrder }) {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const onAdvanceStatus = useSalesOrderAdvanceStatusHandler()
  const pending = useIsMutating({ mutationKey: ADVANCE_STATUS_MUTATION_KEY }) > 0
  const action = useMemo(() => createSalesOrderAdvanceStatusAction(t), [t])
  const runContext = useMemo(() => ({ onAdvanceStatus }), [onAdvanceStatus])

  return (
    <RegistryActionButton
      action={action}
      label={action.labelFor?.(order)}
      loading={pending}
      record={order}
      runContext={runContext}
      access={access}
      variant="outline"
      size="lg"
      className="gap-2 max-sm:min-h-11"
    />
  )
}

function SalesOrderDetailBody({ order }: { order: SalesOrder }) {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const { createInvoice, saveNotes, handingOffInvoice } = useSalesOrderActions()
  const { editorBlocked, setEditorBlocked, createInvoiceAfterSave } =
    useSalesOrderInvoiceAfterSave(createInvoice)

  return (
    <div className="space-y-6">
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
            <StatusBadge status={order.status} />
            <SalesOrderSiteBadge siteId={order.site_id} />
          </span>
        }
        description={t('orders.detail.createdOn', { date: formatDate(order.createdAt) })}
        actions={
          <div className="flex flex-wrap items-center justify-end gap-2">
            <SalesOrderPickHeaderButton order={order} />
            <SalesOrderReleasePicksHeaderButton order={order} />
            <SalesOrderAdvanceStatusHeaderButton order={order} />
            <SalesOrderCancelControl order={order} />
            <SalesOrderDeleteHeaderButton order={order} />
            <SalesOrderHeaderActions
              order={order}
              pending={handingOffInvoice || editorBlocked}
              onCreateInvoice={createInvoiceAfterSave}
            />
          </div>
        }
      />

      <SalesOrderShortageAlert order={order} />
      <SalesOrderCounterParts orderId={order.id} />

      <RecordTasksCard type="sales_order" id={order.id} />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        <div className="space-y-6 lg:col-span-1">
          <SalesOrderCancelledCard order={order} />
          <SalesOrderCustomerCard customer={order.customer} />
          {order.vehicle && <SalesOrderVehicleCard vehicle={order.vehicle} />}
          {order.invoice && <SalesOrderInvoiceCard invoice={order.invoice} />}
          <DownPaymentsCard
            source={{ salesOrderId: order.id }}
            canRequest={order.status !== 'INVOICED' && order.status !== 'CANCELLED'}
          />
          <SalesOrderScannerCard order={order} />
          <SalesOrderNotesCard
            notes={order.notes}
            readOnly={order.status === 'INVOICED' || !canUpdateSalesOrder(access)}
            onSave={(next) => saveNotes(order, next)}
          />
        </div>

        <div className="lg:col-span-2">
          <PartSupplyProvider kind="sales" orderId={order.id}>
            <PartSupplyLoadError />
            <SalesOrderItemsWithPicking order={order} onBlockedChange={setEditorBlocked} />
          </PartSupplyProvider>
        </div>
      </div>
    </div>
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
