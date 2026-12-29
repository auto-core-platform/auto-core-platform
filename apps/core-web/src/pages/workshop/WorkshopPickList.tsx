import { useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { formatDateTime } from '@/lib/format'
import { DataTable } from '@/components/data-table/DataTable'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { useWorkshopPickList, useWorkshopPickShortages } from '@/api/workshop'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { WorkshopOrderPickDrawer } from '@/features/workshop/components/WorkshopOrderPickDrawer'
import { PickApprovalBadge } from '@/features/workshop/components/PickApprovalBadge'
import { PickQueueProgressCell } from '@/features/workshop/components/PickQueueProgressCell'
import { PICK_PROGRESS_FILTER_FIELD } from '@/features/workshop/pick-progress'
import { toPickQueueRow, type WorkshopPickQueueRow } from '@/features/workshop/pick-queue-row'
import { usePickQueueDrawer } from '@/features/workshop/use-pick-queue-drawer'
import { PickBoxReturnButton } from '@/features/workshop/components/PickBoxReturnButton'
import { WorkshopPartRequestsPanel } from '@/features/workshop/components/WorkshopPartRequestsPanel'
import { PickQueueHeaderActions } from '@/features/workshop/components/PickQueueHeaderActions'
import { PAGE_HEADER_ROW } from '@/lib/page-header'
import { cn } from '@/lib/utils'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { canManageWorkshopTasks } from '@/features/actions/action-role-predicates'
import { OrderPriorityBadge } from '@/components/workshop/OrderPriorityBadge'
import { PickQueueWhenFilter } from '@/features/workshop/components/PickQueueWhenFilter'
import { usePickBoxReturn } from '@/features/workshop/use-pick-box-return'
import { usePickQueueWhen } from '@/features/workshop/use-pick-queue-when'

/** Up to 1024 px the table columns do not fit next to the sidebar: rows are cards with every value in view (AUT-4102). */
const LIST_BELOW_WIDTH = 1025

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
  const access = useAccess()
  const canPick = canManageWorkshopTasks(access)
  const drawer = usePickQueueDrawer()

  const { queryParams, ...tableState } = useDataTableQuery({ defaultPageSize: 10 })
  const { setPagination } = tableState
  const [when, setWhen] = usePickQueueWhen(() => setPagination((current) => ({ ...current, pageIndex: 0 })))
  const { data: responseData, isLoading, isError, refetch } = useWorkshopPickList(queryParams, when)

  const pageOrderIds = useMemo(() => (responseData?.data ?? []).map((order) => order.id), [responseData])
  const { data: shortages } = useWorkshopPickShortages(pageOrderIds, can(access, 'workshop.parts.pick'))
  const shortageIds = useMemo(() => new Set(shortages?.shortageOrderIds ?? []), [shortages])

  const rows = useMemo(() => (responseData?.data ?? []).map(toPickQueueRow), [responseData])
  // "All staged" needs an empty queue: not one empty day or an empty page past the end (AUT-4103).
  const isQueueClear = !isError && when === 'all' && responseData?.meta?.total === 0

  const waitingBoxes = useMemo(
    () => rows.filter((row) => row.boxToReturn).map((row) => ({ orderId: row.id, orderNo: row.orderNo })),
    [rows],
  )
  const boxReturn = usePickBoxReturn(waitingBoxes)

  const columns: ColumnDef<WorkshopPickQueueRow>[] = [
    {
      accessorKey: 'orderNo',
      meta: { mobile: 'trailing' },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('pick.queue.columns.orderNo')} />
      ),
      cell: ({ row }) => (
        <span className='inline-flex flex-wrap items-center gap-2'>
          <span className='font-medium'>{row.original.orderNo}</span>
          {/* The CSV keeps the bare number; the priority has its own column. */}
          <span className='contents' data-csv-skip>
            <OrderPriorityBadge priority={row.original.priority} />
          </span>
        </span>
      ),
    },
    {
      // Carries the priority filter; the badge next to the order number already shows the value.
      accessorKey: 'priority',
      enableSorting: false,
      meta: {
        mobile: 'hidden',
        defaultHidden: true,
        label: t('pick.queue.columns.priority'),
        filter: {
          type: 'faceted',
          title: t('pick.queue.columns.priority'),
          options: (['URGENT', 'HIGH', 'NORMAL'] as const).map((value) => ({ value, label: t(`taskList.priority.${value}`) })),
        },
      },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('pick.queue.columns.priority')} />
      ),
      cell: ({ row }) => t(`taskList.priority.${row.original.priority ?? 'NORMAL'}`),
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
            row.original.boxToReturn ? (
              <PickBoxReturnButton orderId={row.original.id} boxReturn={boxReturn} access={access} />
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
      accessorKey: 'approval',
      enableSorting: false,
      meta: {
        mobile: 'additional',
        label: t('pick.queue.columns.approval'),
        filter: {
          type: 'faceted',
          title: t('pick.queue.columns.approval'),
          options: [{ value: 'waiting', label: t('pick.queue.approval.waiting') }],
        },
      },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('pick.queue.columns.approval')} />
      ),
      cell: ({ row }) => (
        <CardValue label={t('pick.queue.columns.approval')}>
          {row.original.approval ? (
            <PickApprovalBadge approval={row.original.approval} />
          ) : (
            <span className='text-muted-foreground'>—</span>
          )}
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
      <div className={cn(PAGE_HEADER_ROW, 'flex-wrap gap-4')}>
        <div className='min-w-0 max-sm:w-full'>
          <h1 className='text-2xl font-semibold tracking-tight'>{t('pick.queue.title')}</h1>
        </div>
        <PickQueueHeaderActions />
      </div>

      <WorkshopPartRequestsPanel />

      <PickQueueWhenFilter value={when} onChange={setWhen} />

      {/* Search and filters take their own line, so the table buttons wrap below them instead of over them. */}
      <div className='max-[1025px]:[&_[data-list-filter]]:basis-full'>
        <DataTable
          columns={columns}
          data={rows}
          listBelowWidth={LIST_BELOW_WIDTH}
          saveViewTitle={t('pick.queue.saveViewTitle')}
          pageCount={responseData?.meta?.pageCount ?? 1}
          isLoading={isLoading}
          // A failed load is not an empty queue (AUT-4103): the empty text needs an answer from the API.
          isError={isError}
          hasUsableData={responseData !== undefined}
          fetchErrorMessage={isError ? t('pick.queue.loadFailed') : undefined}
          onRetry={() => void refetch()}
          emptyState={isQueueClear ? { message: t('pick.queue.allStaged') } : undefined}
          searchPlaceholder={t('pick.queue.searchPlaceholder')}
          rowBehaviour={{
            // Read-only roles cannot pick: no click target without a reaction (the drawer renders nothing for them).
            onRowClick: canPick ? drawer.openRow : undefined,
          }}
          {...tableState}
        />
      </div>

      <WorkshopOrderPickDrawer
        open={drawer.isOpen}
        orderId={drawer.activeOrderId}
        mechanicName={rows.find((row) => row.id === drawer.activeOrderId)?.mechanic}
        onOpenChange={drawer.onOpenChange}
      />
    </div>
  )
}
