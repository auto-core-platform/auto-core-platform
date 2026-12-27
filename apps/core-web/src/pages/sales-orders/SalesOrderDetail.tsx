import { useMemo } from 'react'
import { PartSupplyProvider } from '@/features/part-supply/PartSupplyProvider'
import { PartSupplyLoadError } from '@/features/part-supply/PartSupplyLoadError'
import { useIsMutating } from '@tanstack/react-query'
import { useParams, Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { Access } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { ADVANCE_STATUS_MUTATION_KEY, useSalesOrder } from '@/api/sales-orders'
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
import { SalesOrderBillToCard } from './SalesOrderBillToCard'
import { SalesOrderCancelControl } from './SalesOrderCancelControl'
import { SalesQuoteActions } from './SalesQuoteActions'
import { isSalesQuoteStatus } from '@/lib/sales-quote-status'
import { salesOrderDisplayStatus, salesQuoteValidUntil } from './sales-quote'
import { SalesOrderPrintMenu } from './SalesOrderPrintMenu'
import {
  SalesOrderCancelledCard,
  SalesOrderCustomerCard,
  SalesOrderItemsCard,
  SalesOrderLinkedOrdersCard,
  SalesOrderNotesCard,
  SalesOrderScannerCard,
  SalesOrderVehicleCard,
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
import { SalesOrderRecipientControls } from './SalesOrderRecipientControls'
import { openInvoiceLabelKey } from './sales-order-invoice-link'
import { WalkInCompanyInvoice } from './WalkInCompanyInvoice'
import { isCustomerBlocked } from '@/components/customers/CustomerBlockBadge'
import { DownPaymentsCard } from '@/components/down-payments/DownPaymentsCard'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import {
  createSalesOrderAdvanceStatusAction,
  createSalesOrderInvoiceAction,
  createSalesOrderPartialInvoiceAction,
  isSalesOrderInvoiceBlockedByNoItems,
  createSalesOrderReleasePicksAction,
  createSalesOrderRowActions,
} from '@/features/actions/sales-order-row-actions'
import { canUpdateSalesOrder } from '@/features/actions/action-role-predicates'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useSalesLocaleReady, useSalesOrderActions } from './useSalesOrderActions'
import { useSalesOrderInvoiceAfterSave } from './useSalesOrderInvoiceAfterSave'
import { useSalesOrderDeleteHandler } from './use-sales-order-delete-handler'
import { useSalesOrderAdvanceStatusHandler } from './use-sales-order-advance-status-handler'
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
  // AUT-3337: issuing checks who pays.
  const blocked = isCustomerBlocked((order.bill_to_customer ?? order.customer).block_level)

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
      className="mt-2 max-sm:min-h-11"
      disabled={pending}
      aria-busy={pending}
    />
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

/** Invoiced, cancelled and quoted orders have no picks to give back. */
function hasReleasablePicks({ status }: SalesOrder): boolean {
  return status !== 'INVOICED' && status !== 'CANCELLED' && !isSalesQuoteStatus(status)
}

/** A cancelled order or a quote explains itself; the notice is for other locked orders. */
function showsLockedNotice(order: SalesOrder): boolean {
  return !isSalesOrderEditable(order) && order.status !== 'CANCELLED' && !isSalesQuoteStatus(order.status)
}

/** The recipient stays changeable until there is an invoice; a closed order or quote keeps it. */
function canChangeBillTo({ invoice, status }: SalesOrder, access: Access): boolean {
  const open = status !== 'INVOICED' && status !== 'CANCELLED' && status !== 'QUOTE_REJECTED'
  return !invoice && open && canUpdateSalesOrder(access)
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
  const releasePicks = useSalesOrderReleasePicksHandler()
  const canRelease = hasReleasablePicks(order) && canUpdateSalesOrder(access)
  if (canUpdateSalesOrder(access) && isSalesOrderEditable(order)) {
    return <SalesOrderLinesEditor key={order.id} order={order} onBlockedChange={onBlockedChange} />
  }
  return (
    <div className="space-y-2">
      {showsLockedNotice(order) && <SalesOrderLockedNotice />}
      <SalesOrderItemsCard
        order={order}
        onReleaseLine={canRelease ? (itemId) => releasePicks(order.id, itemId) : undefined}
      />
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

/**
 * Cards above the lines, side by side from tablet width. Customer and vehicle get twice the share so they stay low,
 * the invoice recipient takes a whole row while it has input fields, and the invoice card widens for credit notes.
 */
const INFO_ROW =
  'flex flex-col gap-4 md:flex-row md:flex-wrap md:items-start md:[&>*]:min-w-0 md:[&>*]:flex-[1_1_8.5rem] md:[&>[data-slot=customer]]:flex-[2_1_14rem] md:[&>[data-slot=vehicle]]:flex-[2_1_13rem] md:[&>[data-testid=sales-order-bill-to]]:basis-[10.5rem] md:[&>[data-testid=sales-order-bill-to]:has(input)]:basis-full md:[&>[data-testid=sales-order-recipient-controls]]:basis-[10.5rem] md:[&>[data-testid=sales-order-recipient-controls]:has([data-slot=customer-search])]:basis-full md:[&>[data-testid=sales-order-invoice-card]]:basis-[10.5rem] md:[&>[data-testid=sales-order-invoice-card]:has([data-slot=credit-notes])]:basis-[20rem]'

function SalesOrderDetailBody({ order }: { order: SalesOrder }) {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const { createInvoice, saveNotes, handingOffInvoice } = useSalesOrderActions()
  const { editorBlocked, setEditorBlocked, createInvoiceAfterSave, createPartialInvoiceAfterSave } =
    useSalesOrderInvoiceAfterSave(createInvoice)
  const isQuote = isSalesQuoteStatus(order.status)
  const description = useSalesOrderDescription(order)
  const invoicePending = handingOffInvoice || editorBlocked

  return (
    <div className="space-y-4">
      <PageHeader
        className="mb-4"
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
          <div className="flex flex-wrap items-center justify-end gap-2">
            <SalesOrderPrintMenu order={order} />
            <SalesOrderReleasePicksHeaderButton order={order} />
            <SalesOrderAdvanceStatusHeaderButton order={order} />
            <SalesOrderCancelControl order={order} />
            <SalesOrderDeleteHeaderButton order={order} />
            <SalesQuoteActions order={order} editorBlocked={editorBlocked} />
            {!isQuote && (
              <SalesOrderHeaderActions
                order={order}
                pending={invoicePending}
                onCreateInvoice={createInvoiceAfterSave}
              />
            )}
          </div>
        }
      />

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

      <div className={INFO_ROW}>
        <SalesOrderCancelledCard order={order} />
        {/* A walk-in order moves to a named customer with its own button (AUT-3368). */}
        <SalesOrderCustomerCard customer={order.customer}>
          {order.customer.is_walk_in ? <WalkInCompanyInvoice order={order} /> : null}
        </SalesOrderCustomerCard>
        <SalesOrderRecipientControls order={order} />
        <SalesOrderBillToCard
          order={order}
          editable={canChangeBillTo(order, access)}
        />
        {order.vehicle && <SalesOrderVehicleCard vehicle={order.vehicle} />}
        {order.invoice && <SalesOrderInvoiceCard orderId={order.id} invoice={order.invoice} />}
        <SalesOrderLinkedOrdersCard order={order} />
        <SalesOrderScannerCard order={order} />
        <SalesOrderNotesCard
          notes={order.notes}
          readOnly={order.status === 'INVOICED' || !canUpdateSalesOrder(access)}
          onSave={(next) => saveNotes(order, next)}
        />
      </div>

      <PartSupplyProvider kind="sales" orderId={order.id}>
        <PartSupplyLoadError />
        <SalesOrderItemsWithPicking order={order} onBlockedChange={setEditorBlocked} />
      </PartSupplyProvider>

      {!isQuote && (
        <DownPaymentsCard
          source={{ salesOrderId: order.id }}
          canRequest={order.status !== 'INVOICED' && order.status !== 'CANCELLED'}
        />
      )}
      <RecordTasksCard type="sales_order" id={order.id} />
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
