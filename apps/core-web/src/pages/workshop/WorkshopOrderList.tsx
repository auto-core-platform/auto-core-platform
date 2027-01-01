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
import { CURSOR_PAGE_LIMIT } from '@/api/cursor-list'
import { finalizeBookingSlug } from '@/lib/booking-slug'
import { formatLocalIsoDate } from '@/lib/period-presets'
import { cn } from '@/lib/utils'
import { workshopKeys } from '@/api/workshop'
import { DASHBOARD_WIDGET_SOURCE_WORKSHOP_ORDERS } from '@/features/dashboard-widgets/sources'
import { WorkshopOrderPeekSheet } from '@/features/peek/WorkshopOrderPeekSheet'
import { usePeekSearchParam } from '@/features/peek/use-peek-search-param'
import { useWorkshopOrderListRowBehaviour } from './useWorkshopOrderListRowBehaviour'
import { useWorkshopMechanicNames } from './useWorkshopMechanicNames'
import { useWorkshopOrderListColumns } from './useWorkshopOrderListColumns'
import { useWorkshopOrderQuickFilter, WorkshopOrderQuickFilters } from './WorkshopOrderQuickFilters'
import { WorkshopOrderFilterMarks } from './WorkshopOrderFilterMarks'
import { toWorkshopOrderRowExport } from './useWorkshopOrderListPendingRows'
import { useWorkshopOrderListView } from './useWorkshopOrderListView'
import { useServiceAdvisorOptions } from './use-service-advisor-options'
import { useWorkshopOrderBulkActions } from './WorkshopOrderBulkActions'

/**
 * AUT-4906: the narrow checkbox column; on tablets the other cells give it room, so the mechanic stays in view (AUT-4033).
 * The sort button of the next heading reaches 12 px to the left: 6 px stay free, so both are safe to hit (WCAG 2.5.8).
 * On phones the checkbox stands in the last line of the card, beside "…": next to the customer it would push the status
 * onto a line of its own and only one card would fit on the first screen.
 */
const SELECTABLE_LIST_CLASS =
  'max-md:[&_li>label]:order-last max-md:[&_li>button]:order-last lg:[&_th:has([role=checkbox])]:pr-1.5 md:max-lg:[&_td]:px-1.5 md:max-lg:[&_th]:px-1.5 md:max-lg:[&_td[data-column-id=select]]:px-1 md:max-lg:[&_th:has([role=checkbox])]:px-1 md:max-lg:[&_th:has([role=checkbox])+th_button]:-ml-1'
const LIST_CLASS = 'md:max-lg:[&_td]:px-2 md:max-lg:[&_th]:px-2'

/** "Werkstattaufträge" becomes werkstattauftraege-YYYY-MM-DD.csv: umlauts are spelled out, not dropped (AUT-4023). */
function orderCsvFileName(title: string) {
  return `${finalizeBookingSlug(title)}-${formatLocalIsoDate(new Date())}.csv`
}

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
  // AUT-4026: a sorted (paged) view shows as many rows at a time as the unsorted one loads.
  const { queryParams, ...tableState } = useDataTableQuery({ defaultPageSize: CURSOR_PAGE_LIMIT })
  const { list, rows, listRef } = useWorkshopOrderListView(queryParams)
  const quick = useWorkshopOrderQuickFilter(queryParams, tableState.setColumnFilters, t, list)
  const peek = usePeekSearchParam()
  const mechanicNameById = useWorkshopMechanicNames()
  const { openCreate, dialogProps } = useOrderCreateDialog()
  const advisors = useServiceAdvisorOptions()
  const columns = useWorkshopOrderListColumns(t, tCommon, mechanicNameById, advisors.options)
  const bulk = useWorkshopOrderBulkActions('infinite' in list.tableProps ? list.tableProps.infinite?.queryKey : undefined)
  const rowBehaviour = useWorkshopOrderListRowBehaviour(
    t,
    navigate,
    queryClient,
    peek.openPeek,
    rows.loadedRows,
  )

  return (
    <div ref={listRef} className='space-y-6 [&_[data-returned]]:bg-primary/10'>
      <PageHeader
        className='max-md:mb-4'
        title={t('orders.list.title')}
        actions={<WorkshopOrderListActions openCreate={openCreate} />}
      />
      {/* AUT-4033: one line per cell from 1024 px (ten orders on a desktop); tighter cells on tablets, up to the mechanic in view. */}
      <div className={cn('lg:[&_tbody_td]:whitespace-nowrap', bulk.bulkActions ? SELECTABLE_LIST_CLASS : LIST_CLASS)}>
        <DataTable
          columns={columns}
          data={rows.loadedRows}
          saveViewTitle={t('orders.list.saveViewTitle')}
          csvFileName={orderCsvFileName(t('orders.list.saveViewTitle'))}
          dashboardSource={DASHBOARD_WIDGET_SOURCE_WORKSHOP_ORDERS}
          {...list.tableProps}
          actionsInMenu
          exportAllRows={toWorkshopOrderRowExport(list.exportAllOrders)}
          isPlaceholderData={list.tableProps.isPlaceholderData || rows.showingStaleError}
          presentationLatencyRef={presentationLatencyRef}
          searchPlaceholder={t('orders.list.searchPlaceholder')}
          suggestionType='customer'
          suggestionsApplySearch
          toolbarFilters={<WorkshopOrderQuickFilters active={quick.active} counts={quick.counts} onSelect={quick.select} t={t} />}
          toolbarMarks={
            <WorkshopOrderFilterMarks
              filters={queryParams.filters}
              onRemove={quick.remove}
              mechanicNames={mechanicNameById}
              advisorNames={advisors.names}
            />
          }
          emptyState={quick.emptyState(list.isError, <WorkshopOrderListEmptyAction openCreate={openCreate} />)}
          bulkActions={bulk.bulkActions}
          rowBehaviour={rowBehaviour}
          {...tableState}
        />
      </div>
      {bulk.dialog}
      <WorkshopOrderIntakeDialog {...dialogProps} />
      <WorkshopOrderPeekSheet t={t} peekId={peek.peekId} isPeekOpen={peek.isPeekOpen} closePeek={peek.closePeek} />
    </div>
  )
}
