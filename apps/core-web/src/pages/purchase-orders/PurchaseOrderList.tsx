import { useMemo } from 'react'
import { type LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { useDeletePurchaseOrder } from '@/api/purchase-orders'
import { usePurchaseOrderListState, usePurchaseOrderOtherStatusMatches, usePurchaseOrderStatusCounts } from '@/api/purchase-order-list'
import { PURCHASE_ORDER_STATUS_FILTERS, purchaseOrderStatusFilter } from '@/api/purchase-order-status-filter'
import { DataTableStatusQuickFilter } from '@/components/data-table/data-table-status-quick-filter'
import type { ColumnFiltersState } from '@tanstack/react-table'
import { Button } from '@/components/ui/button'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { PackageCheck, PackagePlus, PackageSearch, Plus } from 'lucide-react'
import { canAny } from '@/access/access'
import { formatCurrency, formatDate } from '@/lib/format'
import { countMissingCost } from './MissingCostNotice'
import { purchaseOrderTotal } from './purchase-order-total'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { DataTable } from '@/components/data-table/DataTable'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { StatusBadge } from '@/components/status/StatusBadge'
import { DataTablePendingIcon, InteractionErrorMarker, isDataTablePendingRow } from '@/components/data-table/data-table-states'
import type { PendingCreateRow } from '@/features/interaction/use-list-pending-create'
import type { PurchaseOrder } from '@/api/types'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useAccess } from '@/access/use-access'
import { canCreatePurchaseOrder, canReceivePurchaseOrder, canReceiveWithoutOrder } from '@/features/actions/action-role-predicates'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { WithoutOrderBadge } from './WithoutOrderBadge'
import { createPurchaseOrderListActions } from '@/features/actions/purchasing-vendor-actions'
import { toast } from 'sonner'
import { DASHBOARD_WIDGET_SOURCE_PURCHASE_ORDERS } from '@/features/dashboard-widgets/sources'
import { useFinanceRemovableList } from '@/features/actions/use-finance-removable-list'
import { getErrorMessage } from '@/lib/error-utils'
import { PAGE_HEADER_ROW } from '@/lib/page-header'
import { usePurchaseOrderPendingCreate } from './usePurchaseOrderPendingCreate'
import { PurchaseOrderDeliveryCell, PurchaseOrderDeliveryHeader } from './PurchaseOrderDeliveryDate'

function withStatusFilter(previous: ColumnFiltersState, status: string | undefined): ColumnFiltersState {
    const rest = previous.filter((filter) => filter.id !== 'status')
    return status ? [...rest, { id: 'status', value: status }] : rest
}

/** AUT-2585: shown when the search finds nothing under the active status chip but does in other statuses. */
function OtherStatusHint({ count, onReset }: { count: number; onReset: () => void }) {
    const { t } = useTranslation('finance')
    if (count <= 0) return null
    return (
        <Button asChild variant="link" className="h-auto min-h-11 justify-start px-0 text-left whitespace-normal">
            <button type="button" onClick={onReset} data-testid="po-other-status-hint">
                {t('purchaseOrders.list.otherStatusHint', { count })}
            </button>
        </Button>
    )
}

/** AUT-3296: why a search hit matches when neither its number nor its supplier says so. */
function SearchMatchHint({ match }: { match?: string }) {
    const { t } = useTranslation('finance')
    if (!match) return null
    return <span className="basis-full text-xs font-normal break-all text-muted-foreground">{t('purchaseOrders.list.searchMatch', { value: match })}</span>
}

function OrderNumberCell({ order, onDismiss, onEdit }: { order: PurchaseOrder; onDismiss: (localId: string) => void; onEdit: (localId: string) => void }) {
    const { t } = useTranslation('common')
    if (!isDataTablePendingRow(order)) {
        return (
            <span className="inline-flex flex-wrap items-center gap-2">
                <Link to={`/purchase-orders/${order.id}`} className="hover:underline font-medium">
                    {order.order_number}
                </Link>
                <WithoutOrderBadge withoutOrder={order.without_order} />
                <SearchMatchHint match={order.search_match} />
            </span>
        )
    }
    const failure = (order as PendingCreateRow<PurchaseOrder>).pendingFailure
    return (
        <div>
            <DataTablePendingIcon label={t('dataTable.loading.pendingRow')} />
            {failure ? (
                <InteractionErrorMarker
                    message={failure}
                    action={{ label: t('dataTable.loading.edit'), onClick: () => onEdit(order.id) }}
                    onDismiss={() => onDismiss(order.id)}
                />
            ) : null}
        </div>
    )
}

function getPurchaseOrderTableLoadingState(
    tableProps: { isLoading?: boolean; hasUsableData?: boolean },
    pendingRowsLength: number,
    dataLength: number,
) {
    const hasPendingRows = pendingRowsLength !== dataLength
    return {
        isLoading: Boolean(tableProps.isLoading) && !hasPendingRows,
        hasUsableData: Boolean(tableProps.hasUsableData) || hasPendingRows,
        bypassSkeleton: hasPendingRows || Boolean(tableProps.hasUsableData),
    }
}

export default function PurchaseOrderList() {
    const access = useAccess()
    const { t, rowBehaviourFor } = useFinanceRemovableList(createPurchaseOrderListActions, '/purchase-orders')
    const { queryParams, ...tableState } = useDataTableQuery({ defaultPageSize: 10 })
    const list = usePurchaseOrderListState(queryParams)
    const statusCounts = usePurchaseOrderStatusCounts()
    const otherStatusMatches = usePurchaseOrderOtherStatusMatches(queryParams, !list.tableProps.isLoading && list.orders.length === 0)
    const deleteMutation = useDeletePurchaseOrder()
    const canShortages = access.ready && canAny(access, ['parts.requisition.purchase'])

    const data = list.orders
    const pending = usePurchaseOrderPendingCreate(data, list.dataUpdatedAt)
    const tableLoading = getPurchaseOrderTableLoadingState(list.tableProps, pending.rows.length, data.length)

    const handleDelete = async (id: string) => {
        try {
            await deleteMutation.mutateAsync(id)
            toast.success(t('purchaseOrders.list.deleted'))
        } catch (error: unknown) {
            toast.error(getErrorMessage(error, t('purchaseOrders.list.deleteFailed')))
        }
    }

    const columns: ColumnDef<PurchaseOrder>[] = useMemo(() => [
        {
            accessorKey: 'order_number',
            meta: { mobile: 'title' },
            header: ({ column }) => <DataTableColumnHeader column={column} title={t('columns.orderNumber')} />,
            cell: ({ row }) => <OrderNumberCell order={row.original} onDismiss={pending.dismiss} onEdit={pending.edit} />,
        },
        {
            accessorKey: 'vendor.name',
            id: 'vendor',
            meta: { mobile: 'subtitle' },
            header: ({ column }) => <DataTableColumnHeader column={column} title={t('columns.vendor')} />,
            cell: ({ row }) => row.original.vendor?.name,
        },
        {
            accessorKey: 'status',
            meta: { mobile: 'status' },
            header: ({ column }) => <DataTableColumnHeader column={column} title={t('columns.status')} />,
            cell: ({ row }) => (isDataTablePendingRow(row.original) ? null : (
                <span className="inline-flex flex-col items-start gap-0.5">
                    <StatusBadge status={row.original.status} />
                    {row.original.supplier_change_pending && (
                        <span className="text-xs text-warning">{t('purchaseOrders.list.supplierNotInformed')}</span>
                    )}
                </span>
            )),
        },
        {
            accessorKey: 'createdAt',
            header: ({ column }) => <DataTableColumnHeader column={column} title={t('columns.date')} />,
            cell: ({ row }) => (isDataTablePendingRow(row.original) ? null : formatDate(row.original.createdAt)),
        },
        {
            accessorKey: 'expected_delivery_date',
            id: 'expected_delivery_date',
            meta: { mobile: 'details' },
            header: ({ column }) => <PurchaseOrderDeliveryHeader column={column} />,
            cell: ({ row }) => (isDataTablePendingRow(row.original) ? null : <PurchaseOrderDeliveryCell po={row.original} />),
        },
        {
            accessorKey: 'items',
            header: t('columns.items'),
            enableSorting: false,
            cell: ({ row }) => (isDataTablePendingRow(row.original) ? null : <div className="text-right">{row.original.items?.length || 0}</div>),
        },
        {
            id: 'total_amount',
            accessorFn: (order) => purchaseOrderTotal(order.items ?? []),
            meta: { mobile: 'trailing', numeric: true },
            header: ({ column }) => <DataTableColumnHeader column={column} title={t('columns.value')} />,
            cell: ({ row }) => (isDataTablePendingRow(row.original) ? null : (countMissingCost(row.original.items ?? []) > 0 ? '—' : formatCurrency(purchaseOrderTotal(row.original.items ?? [])))),
        },
    ], [pending.dismiss, pending.edit, t])

    return (
        <>
            <div className={PAGE_HEADER_ROW}>
                <div className="min-w-0 max-sm:w-full">
                    <h1 className="text-2xl font-semibold tracking-tight">{t('purchaseOrders.list.title')}</h1>
                </div>
                <div className="flex flex-wrap items-center gap-2 max-sm:w-full">
                {canShortages ? (
                    <Button asChild variant="outline" className="max-sm:min-h-11">
                        <Link to="/purchase-orders/shortages">
                            <PackageSearch className="mr-2 h-4 w-4" /> {t('purchaseOrders.list.shortages')}
                        </Link>
                    </Button>
                ) : null}
                {canReceivePurchaseOrder(access) && (
                    <Button asChild variant="outline" className="max-sm:min-h-11">
                        <Link to={APP_ROUTE_PATHS.purchaseOrderDelivery} data-action-id={ENTITY_ACTION_IDS.purchaseOrderReceiveDelivery}>
                            <PackageCheck className="mr-2 h-4 w-4" /> {t('purchaseOrders.incoming.title')}
                        </Link>
                    </Button>
                )}
                {canReceiveWithoutOrder(access) && (
                    <Button asChild variant="outline" className="max-sm:min-h-11">
                        <Link to={APP_ROUTE_PATHS.purchaseOrderWithoutOrder} data-action-id={ENTITY_ACTION_IDS.purchaseOrderReceiveWithoutOrder}>
                            <PackagePlus className="mr-2 h-4 w-4" /> {t('purchaseOrders.withoutOrder.title')}
                        </Link>
                    </Button>
                )}
                {canCreatePurchaseOrder(access) && (
                    <Button asChild className="max-sm:min-h-11">
                        <Link to="/purchase-orders/new" data-action-id={ENTITY_ACTION_IDS.purchaseOrderCreate}>
                            <Plus className="mr-2 h-4 w-4" /> {t('purchaseOrders.list.create')}
                        </Link>
                    </Button>
                )}
                </div>
            </div>

            <OtherStatusHint
                count={otherStatusMatches}
                onReset={() => tableState.setColumnFilters((previous) => withStatusFilter(previous, 'ALL'))}
            />

            <DataTable
                columns={columns}
                data={pending.rows}
                saveViewTitle={t('purchaseOrders.list.saveViewTitle')}
                dashboardSource={DASHBOARD_WIDGET_SOURCE_PURCHASE_ORDERS}
                {...list.tableProps}
                toolbarFilters={
                    <DataTableStatusQuickFilter
                        statuses={PURCHASE_ORDER_STATUS_FILTERS}
                        active={purchaseOrderStatusFilter(queryParams)}
                        counts={statusCounts}
                        onChange={(status) => tableState.setColumnFilters((previous) => withStatusFilter(previous, status))}
                    />
                }
                isLoading={tableLoading.isLoading}
                hasUsableData={tableLoading.hasUsableData}
                bypassSkeleton={tableLoading.bypassSkeleton}
                searchColumn="order_number"
                searchPlaceholder={t('purchaseOrders.list.searchPlaceholder')}
                rowBehaviour={rowBehaviourFor({ onDelete: handleDelete })}
                {...tableState}
            />
        </>
    )
}
