import { type LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { useTranslation } from 'react-i18next'
import { salesOrderMobileDetail, useSalesOrderListState } from '@/api/sales-order-list'
import { Button } from '@/components/ui/button'
import { Plus } from 'lucide-react'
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
import { StatusBadge } from '@/components/status/StatusBadge'
import type { SalesOrder } from '@/api/types'
import { DASHBOARD_WIDGET_SOURCE_SALES_ORDERS } from '@/features/dashboard-widgets/sources'
import { formatDate } from '@/lib/format'
import { PAGE_HEADER_ROW } from '@/lib/page-header'
import { PageLoader } from '@/components/ui/PageLoader'
import { useSalesLocaleReady } from './useSalesOrderActions'
import { useSalesOrderListRowBehaviour } from './useSalesOrderListRowBehaviour'

function SalesOrderDateCell({ order }: { order: SalesOrder }) {
  const isMobile = useIsMobile()
  return isMobile ? salesOrderMobileDetail(order) : formatDate(order.createdAt)
}

function customerDisplayName(customer: SalesOrder['customer']): string {
  return customer.type === 'COMPANY'
    ? customer.company_name ?? ''
    : `${customer.first_name} ${customer.last_name}`
}

function vehicleDisplayName(vehicle: NonNullable<SalesOrder['vehicle']>): string {
  const plate = vehicle.plate?.trim()
  const makeModel = `${vehicle.make} ${vehicle.model}`
  return plate ? `${plate} · ${makeModel}` : makeModel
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
          {row.original.vehicle ? vehicleDisplayName(row.original.vehicle) : t('shared.emDash')}
        </span>
      ),
    },
    {
      accessorKey: 'status',
      meta: { mobile: 'status' },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('orders.list.columns.status')} />
      ),
      cell: ({ row }) => <StatusBadge status={row.original.status} />,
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
          <Button asChild>
            <Link to="/sales-orders/new">
              <Plus className="mr-2 h-4 w-4" /> {t('orders.list.newOrder')}
            </Link>
          </Button>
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
        toolbarFilters={
          <DataTableStatusFilterChips
            statusFilter={statusFilter}
            onRemoveStatus={(status) =>
              tableState.setColumnFilters((previous) => removeStatusFromColumnFilters(previous, status))
            }
          />
        }
        rowBehaviour={rowBehaviour}
        {...tableState}
      />
    </>
  )
}
