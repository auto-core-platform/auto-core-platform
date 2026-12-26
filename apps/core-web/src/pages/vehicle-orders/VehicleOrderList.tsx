import { useEffect, useMemo } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { useAccess } from '@/access/use-access'
import {
  useVehicleOrders,
  vehicleOrderDetailQueryOptions,
  type VehicleOrderKind,
  type VehicleOrderRow,
  type VehicleOrderView,
} from '@/api/vehicle-orders'
import { DataTable } from '@/components/data-table/DataTable'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { StatusQuickFilterToggle } from '@/components/data-table/data-table-status-quick-filters'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createVehicleOrderListActions } from '@/features/actions/vehicle-order-actions'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatIsoDateOnlyLocalized } from '@/lib/format/display'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { scheduleDetailPrefetch } from '@/lib/intent-prefetch'
import { PAGE_HEADER_ROW } from '@/lib/page-header'
import { VehicleOrderBadges } from './vehicle-order-badges'

const VIEWS = ['open', 'overdue', 'arrives_this_month', 'cancelled', 'all'] as const satisfies readonly VehicleOrderView[]

const KINDS = ['customer', 'stock'] as const satisfies readonly VehicleOrderKind[]

const detailPath = (id: string) => APP_ROUTE_PATHS.vehicleOrderDetail.replace(':id', id)

export default function VehicleOrderList() {
  const { t, i18n } = useTranslation('vehicleStock')
  useEffect(() => {
    void ensureNamespaceLoaded('vehicleStock')
  }, [])
  const navigate = useNavigate()
  const access = useAccess()
  const queryClient = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()
  const view = VIEWS.find((entry) => entry === searchParams.get('view')) ?? 'open'
  const kind = KINDS.find((entry) => entry === searchParams.get('for'))
  const { queryParams, ...tableState } = useDataTableQuery({ defaultPageSize: 25 })
  const { data, isLoading, isError, isFetching, refetch } = useVehicleOrders({
    view,
    kind,
    search: queryParams.search ?? '',
    page: queryParams.page,
    limit: queryParams.pageSize,
  })
  const createAction = useMemo(() => createVehicleOrderListActions(t).create, [t])

  const selectView = (next: VehicleOrderView) => {
    setSearchParams((previous) => {
      const params = new URLSearchParams(previous)
      params.set('view', next)
      params.delete('page')
      return params
    })
  }

  /** "For customer" and "for stock" switch each other off; pressing the active one shows both. */
  const toggleKind = (next: VehicleOrderKind) => {
    setSearchParams((previous) => {
      const params = new URLSearchParams(previous)
      if (kind === next) params.delete('for')
      else params.set('for', next)
      params.delete('page')
      return params
    })
  }

  const columns: ColumnDef<VehicleOrderRow>[] = useMemo(() => {
    const day = (value: string | null) =>
      value ? formatIsoDateOnlyLocalized(value, i18n.language) : t('orders.noDate')
    const header = (title: string): ColumnDef<VehicleOrderRow>['header'] =>
      function ColumnHeader({ column }) {
        return <DataTableColumnHeader column={column} title={title} />
      }
    return [
      {
        accessorKey: 'order_number',
        enableSorting: false,
        meta: { mobile: 'subtitle' as const },
        header: header(t('orders.columns.number')),
        cell: ({ row }) => (
          <Link
            to={detailPath(row.original.id)}
            className="font-medium hover:underline max-sm:inline-flex max-sm:min-h-11 max-sm:items-center"
          >
            {row.original.order_number}
          </Link>
        ),
      },
      {
        id: 'car',
        enableSorting: false,
        meta: { mobile: 'title' as const },
        header: header(t('orders.columns.car')),
        cell: ({ row }) => [row.original.make, row.original.model, row.original.variant].filter(Boolean).join(' '),
      },
      {
        id: 'customer',
        enableSorting: false,
        meta: { mobile: 'additional' as const },
        header: header(t('orders.columns.customer')),
        cell: ({ row }) => row.original.customer_name ?? t('orders.forStock'),
      },
      {
        id: 'vendor',
        enableSorting: false,
        meta: { mobile: 'details' as const },
        header: header(t('orders.columns.vendor')),
        cell: ({ row }) => row.original.vendor_name ?? '—',
      },
      {
        id: 'supplier_order_number',
        enableSorting: false,
        meta: { mobile: 'details' as const },
        header: header(t('orders.columns.supplierNumber')),
        cell: ({ row }) => row.original.supplier_order_number ?? '—',
      },
      {
        id: 'promised_date',
        enableSorting: false,
        meta: { mobile: 'details' as const },
        header: header(t('orders.columns.promised')),
        cell: ({ row }) => day(row.original.promised_date),
      },
      {
        id: 'expected_date',
        enableSorting: false,
        meta: { mobile: 'trailing' as const },
        header: header(t('orders.columns.expected')),
        cell: ({ row }) => day(row.original.expected_date),
      },
      {
        id: 'status',
        enableSorting: false,
        meta: { mobile: 'status' as const },
        header: header(t('orders.columns.status')),
        cell: ({ row }) => <VehicleOrderBadges order={row.original} />,
      },
    ]
  }, [t, i18n.language])

  const limit = queryParams.pageSize
  return (
    <>
      <div className={PAGE_HEADER_ROW}>
        <h1 className="text-2xl font-semibold tracking-tight">{t('orders.title')}</h1>
        <RegistryActionButton
          action={createAction}
          record={{}}
          runContext={{ navigate }}
          access={access}
          variant="default"
          className="max-sm:min-h-11"
        />
      </div>
      <DataTable
        columns={columns}
        data={data?.data ?? []}
        pageCount={Math.max(1, Math.ceil((data?.meta.total ?? 0) / limit))}
        isLoading={isLoading}
        isFetching={isFetching}
        isError={isError}
        onRetry={() => void refetch()}
        hasUsableData={Boolean(data)}
        searchPlaceholder={t('orders.search')}
        emptyStateMessage={t('orders.empty')}
        toolbarFilters={
          <div role="group" aria-label={t('orders.viewLabel')} className="flex flex-wrap gap-2">
            {VIEWS.map((entry) => (
              <StatusQuickFilterToggle
                key={entry}
                testId={`vehicle-order-view-${entry}`}
                pressed={view === entry}
                onClick={() => selectView(entry)}
              >
                {t(`orders.views.${entry}`)}
              </StatusQuickFilterToggle>
            ))}
            {KINDS.map((entry) => (
              <StatusQuickFilterToggle
                key={entry}
                testId={`vehicle-order-for-${entry}`}
                pressed={kind === entry}
                onClick={() => toggleKind(entry)}
              >
                {t(`orders.kinds.${entry}`)}
              </StatusQuickFilterToggle>
            ))}
          </div>
        }
        rowBehaviour={{
          onRowClick: (row) => navigate(detailPath(row.id)),
          onRowPrefetch: (row) => scheduleDetailPrefetch(queryClient, vehicleOrderDetailQueryOptions(row.id)),
        }}
        {...tableState}
      />
    </>
  )
}
