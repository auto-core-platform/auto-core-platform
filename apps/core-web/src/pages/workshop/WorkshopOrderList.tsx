import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { TooltipHint } from '@/components/ui/tooltip'
import { Plus } from 'lucide-react'
import { useAccess } from '@/access/use-access'
import { canCreateWorkshopEntry } from '@/features/actions/action-role-predicates'
import { IntakeWriteGate } from './IntakeWriteGate'
import { WorkshopOrderIntakeDialog } from '@/components/workshop/WorkshopOrderIntakeDialog'
import { DataTable } from '@/components/data-table/DataTable'
import { PageHeader } from '@/components/layout/PageHeader'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { useWorkshopOrderListState } from '@/api/workshop-order-list'
import { workshopKeys } from '@/api/workshop'
import { refreshInfiniteLists } from '@/lib/infinite-list-query'
import { DASHBOARD_WIDGET_SOURCE_WORKSHOP_ORDERS } from '@/features/dashboard-widgets/sources'
import { WorkshopOrderPeekSheet } from '@/features/peek/WorkshopOrderPeekSheet'
import { usePeekSearchParam } from '@/features/peek/use-peek-search-param'
import { useWorkshopOrderListRowBehaviour } from './useWorkshopOrderListRowBehaviour'
import { useWorkshopMechanicNames } from './useWorkshopMechanicNames'
import { useWorkshopOrderListColumns } from './useWorkshopOrderListColumns'
import { useWorkshopOrderQuickFilter, WorkshopOrderQuickFilters } from './WorkshopOrderQuickFilters'
import { useWorkshopOrderListRows } from './useWorkshopOrderListPendingRows'

/** Header actions: the create entry only for members who may create work orders (AUT-2406). */
function WorkshopOrderListActions({ setCreateOpen }: { setCreateOpen: (open: boolean) => void }) {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const canCreate = canCreateWorkshopEntry(useAccess())
  return (
    <>
      <TooltipHint hint={t('orders.list.partsPickHint')}>
        <Button variant='outline' onClick={() => navigate('/workshop/pick-list')}>
          {t('orders.list.partsPickQueue')}
        </Button>
      </TooltipHint>
      <IntakeWriteGate allowed={canCreate}>
        <Button onClick={() => setCreateOpen(true)}>
          <Plus className='h-4 w-4 mr-2' />
          {t('orders.list.newOrder')}
        </Button>
      </IntakeWriteGate>
    </>
  )
}

function WorkshopOrderListEmptyAction({ setCreateOpen }: { setCreateOpen: (open: boolean) => void }) {
  const { t } = useTranslation('workshop')
  const canCreate = canCreateWorkshopEntry(useAccess())
  return (
    <IntakeWriteGate allowed={canCreate}>
      <Button onClick={() => setCreateOpen(true)}>
        <Plus className='h-4 w-4 mr-2' />
        {t('orders.list.emptyAction')}
      </Button>
    </IntakeWriteGate>
  )
}

export default function WorkshopOrderList() {
  const { t } = useTranslation('workshop')
  const { t: tCommon } = useTranslation('common')
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [createOpen, setCreateOpen] = useState(false)
  const presentationLatencyRef = useRef<number | null>(null)
  const { queryParams, ...tableState } = useDataTableQuery({ defaultPageSize: 10 })
  const list = useWorkshopOrderListState(queryParams)
  const quick = useWorkshopOrderQuickFilter(queryParams, tableState.setColumnFilters, t)
  const peek = usePeekSearchParam()
  const rows = useWorkshopOrderListRows(list.orders, list.isError)
  const mechanicNameById = useWorkshopMechanicNames()
  // The infinite list only marks itself stale after a create: reload it so the new order shows at once.
  const refreshCreatedOrder = () => void refreshInfiniteLists(queryClient, workshopKeys.orderCursorLists())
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
        actions={
          <>
            <WorkshopOrderListActions setCreateOpen={setCreateOpen} />
          </>
        }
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
        emptyState={quick.emptyState(
          list.isError,
          <WorkshopOrderListEmptyAction setCreateOpen={setCreateOpen} />,
        )}
        rowBehaviour={rowBehaviour}
        {...tableState}
      />
      <WorkshopOrderIntakeDialog open={createOpen} onOpenChange={setCreateOpen} listCreateMode onOrderCreated={refreshCreatedOrder} />
      <WorkshopOrderPeekSheet t={t} peekId={peek.peekId} isPeekOpen={peek.isPeekOpen} closePeek={peek.closePeek} />
    </div>
  )
}
