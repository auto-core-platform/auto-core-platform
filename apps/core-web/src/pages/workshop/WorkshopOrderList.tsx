import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { TooltipHint } from '@/components/ui/tooltip'
import { WorkOrderCreateButton } from '@/features/actions/WorkOrderCreateButton'
import { useAccess } from '@/access/use-access'
import { canCreateWorkshopEntry } from '@/features/actions/action-role-predicates'
import { IntakeWriteGate } from './IntakeWriteGate'
import { WorkshopOrderIntakeDialog } from '@/components/workshop/WorkshopOrderIntakeDialog'
import { DataTable } from '@/components/data-table/DataTable'
import { PageHeader } from '@/components/layout/PageHeader'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { useWorkshopOrderAllViewCount, useWorkshopOrderListState } from '@/api/workshop-order-list'
import { workshopKeys } from '@/api/workshop'
import { DASHBOARD_WIDGET_SOURCE_WORKSHOP_ORDERS } from '@/features/dashboard-widgets/sources'
import { WorkshopOrderPeekSheet } from '@/features/peek/WorkshopOrderPeekSheet'
import { usePeekSearchParam } from '@/features/peek/use-peek-search-param'
import { useWorkshopOrderListRowBehaviour } from './useWorkshopOrderListRowBehaviour'
import { useWorkshopMechanicNames } from './useWorkshopMechanicNames'
import { useWorkshopOrderListColumns } from './useWorkshopOrderListColumns'
import { useWorkshopOrderQuickFilter, WorkshopOrderQuickFilters } from './WorkshopOrderQuickFilters'
import { useWorkshopOrderListRows } from './useWorkshopOrderListPendingRows'

/** Header actions: the create entry only for members who may create work orders (AUT-2406). */
function WorkshopOrderListActions({ openCreate }: { openCreate: () => void }) {
  const { t } = useTranslation('workshop')
  const canCreate = canCreateWorkshopEntry(useAccess())
  return (
    <>
      <TooltipHint hint={t('orders.list.partsPickHint')}>
        <Button variant='outline' asChild>
          <Link to='/workshop/pick-list'>{t('orders.list.partsPickQueue')}</Link>
        </Button>
      </TooltipHint>
      <IntakeWriteGate allowed={canCreate}>
        <WorkOrderCreateButton openCreate={openCreate} />
      </IntakeWriteGate>
    </>
  )
}

function WorkshopOrderListEmptyAction({ openCreate }: { openCreate: () => void }) {
  const { t } = useTranslation('workshop')
  const canCreate = canCreateWorkshopEntry(useAccess())
  return (
    <IntakeWriteGate allowed={canCreate}>
      <WorkOrderCreateButton openCreate={openCreate} label={t('orders.list.emptyAction')} />
    </IntakeWriteGate>
  )
}

/**
 * After a create the new order opens (AUT-2497); once this list has unmounted its cached cursor lists and counts are reset, so the way back
 * loads fresh rows and count. Resetting while the list is mounted would loop its refresh notice.
 */
function useOpenCreatedOrder() {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const created = useRef(false)
  useEffect(
    () => () => {
      if (!created.current) return
      queueMicrotask(() => {
        for (const queryKey of [workshopKeys.orderCursorLists(), workshopKeys.orderCappedCounts()]) {
          void queryClient.resetQueries({ queryKey, type: 'inactive' })
        }
      })
    },
    [queryClient],
  )
  return (orderId: string) => {
    created.current = true
    navigate(`/workshop/orders/${orderId}`)
  }
}

/** Open state and props of the "+ Auftrag" dialog on the list; a created order opens its detail page. */
function useOrderCreateDialog() {
  const [open, setOpen] = useState(false)
  const onOrderCreated = useOpenCreatedOrder()
  return {
    openCreate: () => setOpen(true),
    dialogProps: { open, onOpenChange: setOpen, listCreateMode: true, onOrderCreated },
  }
}

export default function WorkshopOrderList() {
  const { t } = useTranslation('workshop')
  const { t: tCommon } = useTranslation('common')
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const presentationLatencyRef = useRef<number | null>(null)
  const { queryParams, ...tableState } = useDataTableQuery({ defaultPageSize: 10 })
  const list = useWorkshopOrderListState(queryParams)
  const quick = useWorkshopOrderQuickFilter(queryParams, tableState.setColumnFilters, t)
  const peek = usePeekSearchParam()
  const rows = useWorkshopOrderListRows(list.orders, list.isError)
  const mechanicNameById = useWorkshopMechanicNames()
  const { openCreate, dialogProps } = useOrderCreateDialog()
  const allViewCount = useWorkshopOrderAllViewCount(
    queryParams,
    quick.active !== 'all' && list.orders?.length === 0 && !list.tableProps.isFetching,
  )
  const columns = useWorkshopOrderListColumns(t, tCommon, mechanicNameById)
  const rowBehaviour = useWorkshopOrderListRowBehaviour(
    t,
    navigate,
    queryClient,
    peek.openPeek,
    rows.loadedRows,
  )

  return (
    <div className='space-y-6'>
      <PageHeader
        title={t('orders.list.title')}
        actions={<WorkshopOrderListActions openCreate={openCreate} />}
      />
      <DataTable
        columns={columns}
        data={rows.loadedRows}
        saveViewTitle={t('orders.list.saveViewTitle')}
        dashboardSource={DASHBOARD_WIDGET_SOURCE_WORKSHOP_ORDERS}
        {...list.tableProps}
        isPlaceholderData={list.tableProps.isPlaceholderData || rows.showingStaleError}
        presentationLatencyRef={presentationLatencyRef}
        searchPlaceholder={t('orders.list.searchPlaceholder')}
        toolbarFilters={<WorkshopOrderQuickFilters active={quick.active} onSelect={quick.select} t={t} />}
        emptyState={quick.emptyState(list.isError, <WorkshopOrderListEmptyAction openCreate={openCreate} />, allViewCount)}
        rowBehaviour={rowBehaviour}
        {...tableState}
      />
      <WorkshopOrderIntakeDialog {...dialogProps} />
      <WorkshopOrderPeekSheet t={t} peekId={peek.peekId} isPeekOpen={peek.isPeekOpen} closePeek={peek.closePeek} />
    </div>
  )
}
