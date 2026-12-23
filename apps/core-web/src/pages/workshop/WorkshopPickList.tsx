import { formatVehicleLabel } from '@/features/vehicle-incomplete/vehicle-incomplete'
import { useMemo, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { formatDateTime } from '@/lib/format'
import { DataTable } from '@/components/data-table/DataTable'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { useWorkshopPickList, useWorkshopPickShortages } from '@/api/workshop'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { WorkshopOrderPickDrawer } from '@/features/workshop/components/WorkshopOrderPickDrawer'
import {
  getWorkshopCustomerDisplayName,
  getPickNeededFrom,
  getPickProgress,
} from '@/features/workshop/pick-utils'
import { PickQueueProgressCell } from '@/features/workshop/components/PickQueueProgressCell'
import { getPickStagingProgress, PICK_PROGRESS_FILTER_FIELD, type PickStagingProgress } from '@/features/workshop/pick-progress'
import { WorkshopPartRequestsPanel } from '@/features/workshop/components/WorkshopPartRequestsPanel'
import { PickQueueHeaderActions } from '@/features/workshop/components/PickQueueHeaderActions'
import { PAGE_HEADER_ROW } from '@/lib/page-header'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { canManageWorkshopTasks } from '@/features/actions/action-role-predicates'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { workshopPickBoxReturnedActionId } from '@/features/actions/workshop-pick-box-actions'
import { PickQueueWhenFilter } from '@/features/workshop/components/PickQueueWhenFilter'
import { usePickBoxReturn } from '@/features/workshop/use-pick-box-return'
import { usePickQueueWhen } from '@/features/workshop/use-pick-queue-when'

interface WorkshopPickQueueRow {
  id: string
  orderNo: string
  customer: string
  vehicle: string
  plate: string
  mechanic: string
  neededFrom: string | null
  stagingProgress: PickStagingProgress
  stagingLocationId: string | null
  stage: 'PLANNED' | 'RETURN' | null
  cancelled: boolean
  pickProgress: { open: number; total: number }
}

/** Card rows have no column header: the label is a CSS pseudo-element (card mode only), not text in the table cell. */
function CardValue({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span
      data-label={label}
      className='in-data-[table-list=true]:before:block in-data-[table-list=true]:before:text-muted-foreground in-data-[table-list=true]:before:content-[attr(data-label)]'
    >
      {children}
    </span>
  )
}

export default function WorkshopPickList() {
  const { t } = useTranslation('workshop')
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null)
  const access = useAccess()
  const canPick = canManageWorkshopTasks(access)
  const [isDrawerOpen, setIsDrawerOpen] = useState(false)

  const { queryParams, ...tableState } = useDataTableQuery({ defaultPageSize: 10 })
  const { setPagination } = tableState
  const [when, setWhen] = usePickQueueWhen(() => setPagination((current) => ({ ...current, pageIndex: 0 })))
  const { data: responseData, isLoading } = useWorkshopPickList(queryParams, when)
  const navigate = useNavigate()

  const pageOrderIds = useMemo(() => (responseData?.data ?? []).map((order) => order.id), [responseData])
  const { data: shortages } = useWorkshopPickShortages(pageOrderIds, can(access, 'workshop.parts.pick'))
  const shortageIds = useMemo(() => new Set(shortages?.shortageOrderIds ?? []), [shortages])

  const rows = useMemo<WorkshopPickQueueRow[]>(() => {
    const source = responseData?.data ?? []
    return source.map((order) => {
      return {
        id: order.id,
        orderNo: order.order_number ?? order.id,
        customer: getWorkshopCustomerDisplayName(order),
        vehicle: `${formatVehicleLabel(order.vehicle)}`,
        plate: order.vehicle.plate ?? '',
        mechanic: order.mechanic_name ?? '',
        neededFrom: getPickNeededFrom(order),
        stagingProgress: getPickStagingProgress(order),
        stagingLocationId: order.stagingLocationId ?? null,
        stage: order.pick_stage ?? null,
        cancelled: order.status === 'CANCELLED',
        pickProgress: getPickProgress(order),
      }
    })
  }, [responseData])

  const cancelledBoxes = useMemo(
    () => rows.filter((row) => row.cancelled).map((row) => ({ orderId: row.id, orderNo: row.orderNo })),
    [rows],
  )
  const boxReturn = usePickBoxReturn(cancelledBoxes)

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
      id: PICK_PROGRESS_FILTER_FIELD,
      accessorFn: (row) => row.stagingProgress.state,
      enableSorting: false,
      meta: {
        mobile: 'status',
        label: t('pick.queue.columns.staging'),
        filter: {
          type: 'faceted',
          title: t('pick.queue.columns.staging'),
          options: [
            { value: 'open', label: t('pick.queue.progress.state.open') },
            { value: 'partial', label: t('pick.queue.progress.state.partial') },
          ],
        },
      },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('pick.queue.columns.staging')} />
      ),
      cell: ({ row }) => (
        <PickQueueProgressCell
          hasShortage={shortageIds.has(row.original.id)}
          progress={row.original.stagingProgress}
          stagingLocationId={row.original.stagingLocationId}
          stage={row.original.stage}
          returnButton={
            row.original.cancelled ? (
              <RegistryActionByIdButton
                definitions={[boxReturn.action]}
                actionId={workshopPickBoxReturnedActionId(row.original.id)}
                record={{}}
                runContext={{ boxReturned: (orderId: string) => void boxReturn.boxReturned(orderId) }}
                access={access}
                label={t('pick.queue.stage.confirmReturn')}
                loading={boxReturn.isPending}
                className='min-h-11'
              />
            ) : undefined
          }
        />
      ),
    },
    {
      accessorKey: 'neededFrom',
      meta: { mobile: 'additional' },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('pick.queue.columns.neededFrom')} />
      ),
      cell: ({ row }) => (
        <CardValue label={t('pick.queue.columns.neededFrom')}>
          {row.original.neededFrom ? (
            <span className='tabular-nums'>{formatDateTime(row.original.neededFrom)}</span>
          ) : (
            <span className='text-muted-foreground'>—</span>
          )}
        </CardValue>
      ),
    },
    {
      accessorKey: 'plate',
      meta: { mobile: 'additional' },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('pick.queue.columns.plate')} />
      ),
      cell: ({ row }) => (
        <CardValue label={t('pick.queue.columns.plate')}>
          {row.original.plate || <span className='text-muted-foreground'>—</span>}
        </CardValue>
      ),
    },
    {
      accessorKey: 'mechanic',
      meta: { mobile: 'additional' },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('pick.queue.columns.mechanic')} />
      ),
      cell: ({ row }) => (
        <CardValue label={t('pick.queue.columns.mechanic')}>
          {row.original.mechanic || <span className='text-muted-foreground'>—</span>}
        </CardValue>
      ),
    },
    {
      accessorKey: 'pickProgress',
      meta: { mobile: 'additional' },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('pick.queue.columns.progress')} />
      ),
      cell: ({ row }) => (
        <CardValue label={t('pick.queue.columns.progress')}>
          <span className='tabular-nums'>{t('pick.queue.progressValue', row.original.pickProgress)}</span>
        </CardValue>
      ),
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
  ]

  return (
    <div className='space-y-6'>
      <div className={PAGE_HEADER_ROW}>
        <div className='min-w-0 max-sm:w-full'>
          <h1 className='text-2xl font-semibold tracking-tight'>{t('pick.queue.title')}</h1>
        </div>
        <PickQueueHeaderActions />
      </div>

      <WorkshopPartRequestsPanel />

      <PickQueueWhenFilter value={when} onChange={setWhen} />

      <DataTable
        columns={columns}
        data={rows}
        saveViewTitle={t('pick.queue.saveViewTitle')}
        pageCount={responseData?.meta?.pageCount ?? 1}
        isLoading={isLoading}
        searchPlaceholder={t('pick.queue.searchPlaceholder')}
        rowBehaviour={{
          // Read-only roles cannot pick: no click target without a reaction (the drawer renders nothing for them).
          onRowClick: canPick
            ? (row) => {
                // A box to put back is handled on the order itself (return the staged parts there).
                if (row.stage === 'RETURN') {
                  navigate(`/workshop/orders/${row.id}`)
                  return
                }
                setActiveOrderId(row.id)
                setIsDrawerOpen(true)
              }
            : undefined,
        }}
        {...tableState}
      />

      <WorkshopOrderPickDrawer
        open={isDrawerOpen}
        orderId={activeOrderId}
        mechanicName={rows.find((row) => row.id === activeOrderId)?.mechanic}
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
