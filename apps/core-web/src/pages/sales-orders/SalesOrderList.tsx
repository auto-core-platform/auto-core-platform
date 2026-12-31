import { type LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { useTranslation } from 'react-i18next'
import { useAuthSession } from '@/api/auth-session'
import { salesOrderMobileDetail, useSalesOrderListState } from '@/api/sales-order-list'
import { Button } from '@/components/ui/button'
import { FileText, Plus } from 'lucide-react'
import { useAccess } from '@/access/use-access'
import { canCreateSalesOrder } from '@/features/actions/action-role-predicates'
import { Link } from 'react-router-dom'
import { formatCurrency } from '@/lib/utils'
import { useIsMobile } from '@/hooks/use-mobile'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { DataTable } from '@/components/data-table/DataTable'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import {
  DataTableStatusFilterChips,
  getSingleStatusFilter,
  removeStatusFromColumnFilters,
} from '@/components/data-table/data-table-status-filter-chips'
import {
  DataTableStatusQuickFilters,
  statusesWithoutQuickFilter,
  toggleQuickFilter,
  type StatusQuickFilterOption,
} from '@/components/data-table/data-table-status-quick-filters'
import { formatStatusLabel } from '@/lib/i18n/enum-labels'
import { StatusBadge } from '@/components/status/StatusBadge'
import type { SalesOrder } from '@/api/types'
import { DASHBOARD_WIDGET_SOURCE_SALES_ORDERS } from '@/features/dashboard-widgets/sources'
import { formatDate } from '@/lib/format'
import { PAGE_HEADER_ROW } from '@/lib/page-header'
import { PageLoader } from '@/components/ui/PageLoader'
import { salesOrderDisplayStatus } from './sales-quote'
import { vehicleOptionLabel } from './sales-order-form'
import { useSalesLocaleReady } from './useSalesOrderActions'
import { useSalesOrderListRowBehaviour } from './useSalesOrderListRowBehaviour'

// `QUOTE` means a still valid quote; the server finds expired ones only by `QUOTE_EXPIRED`.
const OPEN_STATUSES = ['QUOTE', 'DRAFT', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED'] as const
const SINGLE_STATUSES = [
  'QUOTE',
  'QUOTE_EXPIRED',
  'QUOTE_REJECTED',
  'DRAFT',
  'CONFIRMED',
  'IN_PROGRESS',
  'COMPLETED',
  'DELIVERED',
  'INVOICED',
  'CANCELLED',
] as const

/**
 * "Open" is every status except invoiced, cancelled, rejected and expired quotes; the single statuses combine freely
 * (multi-select, `filter_status` in the URL). `withDelivered`: "Delivered" is in "Open" and has its own chip, never one
 * without the other, or it would stay in the URL as a filter nobody sees (AUT-4530).
 */
function salesOrderQuickFilterOptions(openLabel: string, withDelivered: boolean): StatusQuickFilterOption[] {
  return [
    { key: 'open', label: openLabel, statuses: withDelivered ? [...OPEN_STATUSES, 'DELIVERED'] : OPEN_STATUSES },
    ...SINGLE_STATUSES.filter((status) => withDelivered || status !== 'DELIVERED').map((status) => ({ key: status, label: formatStatusLabel(status), statuses: [status] })),
  ]
}

function SalesOrderDateCell({ order }: { order: SalesOrder }) {
  const isMobile = useIsMobile()
  return isMobile ? salesOrderMobileDetail(order) : formatDate(order.createdAt)
}

function customerDisplayName(customer: SalesOrder['customer']): string {
  return customer.type === 'COMPANY'
    ? customer.company_name ?? ''
    : `${customer.first_name} ${customer.last_name}`
}

export default function SalesOrderList() {
  const salesLocaleReady = useSalesLocaleReady()
  if (!salesLocaleReady) {
    return <PageLoader />
  }
  return <SalesOrderListContent />
}

function SalesOrderListContent() {
  const { t } = useTranslation('sales')
  const { queryParams, ...tableState } = useDataTableQuery({ defaultPageSize: 10 })
  const list = useSalesOrderListState(queryParams)
  const data = list.orders
  const access = useAccess()
  const rowBehaviour = useSalesOrderListRowBehaviour(data)

  const statusFilter = queryParams.filters.find((filter) => filter.field === 'status')?.value
  const singleStatusFilter = getSingleStatusFilter(queryParams.filters)
  const withDelivered = useAuthSession().data?.counterCollectiveBillingEnabled === true
  const quickFilterOptions = salesOrderQuickFilterOptions(t('orders.list.quickFilters.open'), withDelivered)
  const allColumns: ColumnDef<SalesOrder>[] = [
    {
      accessorKey: 'order_number',
      meta: { mobile: 'title' },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('orders.list.columns.orderNumber')} />
      ),
      cell: ({ row }) => <span className="font-medium">{row.original.order_number}</span>,
    },
    {
      accessorKey: 'createdAt',
      meta: { mobile: 'details' },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('orders.list.columns.date')} />
      ),
      cell: ({ row }) => <SalesOrderDateCell order={row.original} />,
    },
    {
      id: 'customer',
      meta: { mobile: 'subtitle' },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('orders.list.columns.customer')} />
      ),
      cell: ({ row }) => <span>{customerDisplayName(row.original.customer)}</span>,
    },
    {
      accessorKey: 'vehicle',
      meta: { mobile: 'hidden' },
      header: t('orders.list.columns.vehicle'),
      enableSorting: false,
      cell: ({ row }) => (
        <span>
          {row.original.vehicle ? vehicleOptionLabel(row.original.vehicle) : t('shared.emDash')}
        </span>
      ),
    },
    {
      accessorKey: 'status',
      meta: { mobile: 'status' },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('orders.list.columns.status')} />
      ),
      cell: ({ row }) => <StatusBadge status={salesOrderDisplayStatus(row.original)} />,
    },
    {
      accessorKey: 'total_amount',
      meta: { mobile: 'trailing' },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('orders.list.columns.total')} />
      ),
      cell: ({ row }) => (
        <div className="text-right font-medium">
          {formatCurrency(Number(row.original.total_amount))}
        </div>
      ),
    },
  ]
  const emptyState = list.isError ? undefined : {
    message: t('orders.list.empty'),
    action: canCreateSalesOrder(access) ? (
      <Button asChild className="min-h-11">
        <Link to="/sales-orders/new">{t('orders.list.emptyAction')}</Link>
      </Button>
    ) : undefined,
  }
  const columns = singleStatusFilter
    ? allColumns.filter((column) => (column as { accessorKey?: string }).accessorKey !== 'status')
    : allColumns

  return (
    <>
      <div className={PAGE_HEADER_ROW}>
        <div className="min-w-0 max-sm:w-full">
          <h1 className="text-2xl font-semibold tracking-tight">{t('orders.list.title')}</h1>
        </div>
        {canCreateSalesOrder(access) && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" className="max-sm:min-h-11" asChild>
              <Link to="/sales-orders/new?quote=1">
                <FileText className="mr-2 h-4 w-4" /> {t('orders.list.newQuote')}
              </Link>
            </Button>
            <Button className="max-sm:min-h-11" asChild>
              <Link to="/sales-orders/new">
                <Plus className="mr-2 h-4 w-4" /> {t('orders.list.newOrder')}
              </Link>
            </Button>
          </div>
        )}
      </div>

      <DataTable
        columns={columns}
        data={data}
        saveViewTitle={t('orders.list.saveViewTitle')}
        dashboardSource={DASHBOARD_WIDGET_SOURCE_SALES_ORDERS}
        {...list.tableProps}
        searchColumn="order_number"
        searchPlaceholder={t('orders.list.searchPlaceholder')}
        suggestionType="customer"
        suggestionsApplySearch
        toolbarFilters={
          <>
            <DataTableStatusQuickFilters
              statusFilter={statusFilter}
              options={quickFilterOptions}
              groupLabel={t('orders.list.quickFilters.label')}
              testIdPrefix="sales-order-quick-filter"
              onToggle={(statuses) => tableState.setColumnFilters((previous) => toggleQuickFilter(previous, statuses))}
            />
            <DataTableStatusFilterChips
              statusFilter={statusesWithoutQuickFilter(statusFilter, quickFilterOptions)}
              onRemoveStatus={(status) =>
                tableState.setColumnFilters((previous) => removeStatusFromColumnFilters(previous, status))
              }
            />
          </>
        }
        emptyState={emptyState}
        rowBehaviour={rowBehaviour}
        {...tableState}
      />
    </>
  )
}
