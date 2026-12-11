import { formatVehicleLabel } from '@/features/vehicle-incomplete/vehicle-incomplete'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { formatDate, formatNumber } from '@/lib/format'
import { ArrowRight, ListChecks } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DataTable } from '@/components/data-table/DataTable'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { useWorkshopPickList, useWorkshopPickShortages } from '@/api/workshop'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { WorkshopOrderPickDrawer } from '@/features/workshop/components/WorkshopOrderPickDrawer'
import {
  getWorkshopCustomerDisplayName,
  getOpenPickPartLines,
  getTotalRequiredQuantity,
} from '@/features/workshop/pick-utils'
import { PickQueueProgressCell } from '@/features/workshop/components/PickQueueProgressCell'
import { getPickProgress, PICK_PROGRESS_FILTER_FIELD, type PickProgress } from '@/features/workshop/pick-progress'
import { WorkshopPartRequestsPanel } from '@/features/workshop/components/WorkshopPartRequestsPanel'
import { PAGE_HEADER_ROW } from '@/lib/page-header'

interface WorkshopPickQueueRow {
  id: string
  orderNo: string
  customer: string
  vehicle: string
  openedAt: string
  progress: PickProgress
  stagingLocationId: string | null
  partLines: number
  requiredQty: number
}

function formatQuantity(value: number) {
  return formatNumber(value, {
    maximumFractionDigits: Number.isInteger(value) ? 0 : 2,
    minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
  })
}

export default function WorkshopPickList() {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null)
  const [isDrawerOpen, setIsDrawerOpen] = useState(false)

  const { queryParams, ...tableState } = useDataTableQuery({ defaultPageSize: 10 })
  const { data: responseData, isLoading } = useWorkshopPickList(queryParams)

  const pageOrderIds = useMemo(() => (responseData?.data ?? []).map((order) => order.id), [responseData])
  const { data: shortages } = useWorkshopPickShortages(pageOrderIds)
  const shortageIds = useMemo(() => new Set(shortages?.shortageOrderIds ?? []), [shortages])

  const rows = useMemo<WorkshopPickQueueRow[]>(() => {
    const source = responseData?.data ?? []
    return source.map((order) => {
      const requiredPartLines = getOpenPickPartLines(order)
      return {
        id: order.id,
        orderNo: order.order_number ?? order.id,
        customer: getWorkshopCustomerDisplayName(order),
        vehicle: `${formatVehicleLabel(order.vehicle)}`,
        openedAt: formatDate(order.createdAt),
        progress: getPickProgress(order),
        stagingLocationId: order.stagingLocationId ?? null,
        partLines: requiredPartLines.length,
        requiredQty: getTotalRequiredQuantity(requiredPartLines),
      }
    })
  }, [responseData])

  const columns: ColumnDef<WorkshopPickQueueRow>[] = [
    {
      accessorKey: 'orderNo',
      meta: { mobile: 'trailing' },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('pick.queue.columns.orderNo')} />
      ),
      cell: ({ row }) => <span className='font-medium'>{row.original.orderNo}</span>,
    },
    {
      accessorKey: 'customer',
      meta: { mobile: 'title' },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('pick.queue.columns.customer')} />
      ),
    },
    {
      accessorKey: 'vehicle',
      meta: { mobile: 'subtitle' },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('pick.queue.columns.vehicle')} />
      ),
    },
    {
      id: PICK_PROGRESS_FILTER_FIELD,
      accessorFn: (row) => row.progress.state,
      meta: {
        mobile: 'status',
        label: t('pick.queue.columns.progress'),
        filter: {
          type: 'faceted',
          title: t('pick.queue.columns.progress'),
          options: [
            { value: 'open', label: t('pick.queue.progress.state.open') },
            { value: 'partial', label: t('pick.queue.progress.state.partial') },
          ],
        },
      },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('pick.queue.columns.progress')} />
      ),
      cell: ({ row }) => (
        <PickQueueProgressCell
          hasShortage={shortageIds.has(row.original.id)}
          progress={row.original.progress}
          stagingLocationId={row.original.stagingLocationId}
        />
      ),
    },
    {
      accessorKey: 'partLines',
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('pick.queue.columns.partLines')} />
      ),
      cell: ({ row }) => <span className='tabular-nums'>{row.original.partLines}</span>,
    },
    {
      accessorKey: 'requiredQty',
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('pick.queue.columns.totalQty')} />
      ),
      cell: ({ row }) => <span className='tabular-nums'>{formatQuantity(row.original.requiredQty)}</span>,
    },
    {
      accessorKey: 'openedAt',
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('pick.queue.columns.opened')} />
      ),
      cell: ({ row }) => <span className='text-muted-foreground'>{row.original.openedAt}</span>,
    },
  ]

  return (
    <div className='space-y-6'>
      <div className={PAGE_HEADER_ROW}>
        <div className='min-w-0 max-sm:w-full'>
          <h1 className='text-2xl font-semibold tracking-tight'>{t('pick.queue.title')}</h1>
        </div>
        <div className='flex items-center gap-2 max-sm:flex-wrap'>
          <Button variant='outline' onClick={() => navigate('/workshop/orders')}>
            <ListChecks className='h-4 w-4 mr-2' />
            {t('pick.queue.workshopOrders')}
          </Button>
          <Button variant='outline' onClick={() => navigate('/workshop/intake')}>
            {t('pick.queue.intake')}
            <ArrowRight className='h-4 w-4 ml-2' />
          </Button>
        </div>
      </div>

      <WorkshopPartRequestsPanel />

      <DataTable
        columns={columns}
        data={rows}
        saveViewTitle={t('pick.queue.saveViewTitle')}
        pageCount={responseData?.meta?.pageCount ?? 1}
        isLoading={isLoading}
        searchPlaceholder={t('pick.queue.searchPlaceholder')}
        rowBehaviour={{
          onRowClick: (row) => {
            setActiveOrderId(row.id)
            setIsDrawerOpen(true)
          },
        }}
        {...tableState}
      />

      <WorkshopOrderPickDrawer
        open={isDrawerOpen}
        orderId={activeOrderId}
        onOpenChange={(nextOpen) => {
          setIsDrawerOpen(nextOpen)
          if (!nextOpen) {
            setActiveOrderId(null)
          }
        }}
      />
    </div>
  )
}
