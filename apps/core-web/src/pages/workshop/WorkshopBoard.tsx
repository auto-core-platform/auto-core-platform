import * as React from 'react'
import { useTranslation } from 'react-i18next'
import {
  DndContext,
  DragOverlay,
  MeasuringStrategy,
} from '@dnd-kit/core'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { PageHeader } from '@/components/layout/PageHeader'
import type { BoardOrder } from '@/api/workshop'
import { HorizontalScrollArea } from '@/components/ui/horizontal-scroll-area'
import { CardSkeleton } from '@/components/ui/skeleton-presets'
import { WorkshopOrderCardOverlay } from '@/components/workshop/WorkshopOrderCard'
import { BoardViewToggle } from '@/components/workshop/BoardViewToggle'
import { BoardConnectionNotice } from '@/components/workshop/BoardConnectionNotice'
import { useDndSensors } from '@/hooks/useDndSensors'
import { createWorkshopBoardAnnouncements } from './workshop-board-announcements'
import { WorkshopBoardColumn } from './WorkshopBoardColumn'
import { mechanicLoadOrders } from './workshop-board-load'
import { CustomerContactProvider } from '@/components/workshop/CustomerContactProvider'
import { WorkshopBoardCompletedSection } from './WorkshopBoardCompletedSection'
import { WorkshopBoardNoMatchLinks } from './WorkshopBoardNoMatchLinks'
import { WorkshopBoardEmptyResources } from './WorkshopBoardEmptyResources'
import { WorkshopBoardLoadError } from '@/components/workshop/WorkshopBoardLoadError'
import { workshopBoardAutoScroll, workshopBoardCollisionDetection } from './workshop-board-collision'
import { createWorkshopBoardDragHandlers } from './workshop-board-drag-handlers'
import { buildQuickAssignTargets } from './workshop-board-model'
import { withMechanicAvailability } from './workshop-board-assign-targets'
import { workshopBoardScrollerClassName } from './workshop-board-column-styles'
import { useWorkshopBoardLanes } from './useWorkshopBoardLanes'
import { WORKSHOP_BOARD_VIEW_MODE_KEY } from './workshop-board-view-mode'
import { useWorkshopBoardMatches } from './useWorkshopBoardMatches'
import { useWorkshopBoardUrlState } from './useWorkshopBoardUrlState'
import { WorkshopBoardSearchBar } from './WorkshopBoardSearchBar'
import { WorkshopBoardMechanicFilter } from './WorkshopBoardMechanicFilter'
import { BoardDayNav } from './BoardDayNav'
import { useBoardDay } from './useBoardDay'
import { useWorkshopBoardData } from './useWorkshopBoardData'
import { useWorkshopBoardAssignment } from './useWorkshopBoardAssignment'
import { BoardHandoverDialog } from './BoardHandoverDialog'
import { BoardBayRemovalDialog } from './BoardBayRemovalDialog'
import { boardReassignAction } from './board-reassign-action'
import { BoardNoShowProvider } from './BoardNoShowProvider'

function WorkshopBoardDragPreview({ order }: { order: BoardOrder | null }) {
  if (!order) return null
  return (
    <div className="w-[min(17rem,100vw-3rem)]">
      <WorkshopOrderCardOverlay order={order} />
    </div>
  )
}

function WorkshopBoardLoading() {
  const { t } = useTranslation('workshop')
  return (
    <div role="status" aria-busy="true" className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <span className="sr-only">{t('board.loading')}</span>
      {Array.from({ length: 4 }, (_, index) => (
        <CardSkeleton key={index} lines={4} />
      ))}
    </div>
  )
}

export default function WorkshopBoard() {
  const { t } = useTranslation('workshop')
  const urlState = useWorkshopBoardUrlState()
  const { viewMode, setViewMode } = urlState
  const [activeId, setActiveId] = React.useState<string | null>(null)

  React.useEffect(() => {
    try {
      window.localStorage.setItem(WORKSHOP_BOARD_VIEW_MODE_KEY, viewMode)
    } catch {
      // ignore
    }
  }, [viewMode])

  const boardDay = useBoardDay()
  const { resourcesData, boardData, boardLoadedAt, reloadBoard, isLoading, hasLoadError, retryLoad } = useWorkshopBoardData(
    boardDay.date,
    viewMode === 'status',
  )
  const sensors = useDndSensors()
  const canAssign = can(useAccess(), 'workshop.board.assign')

  const orders = React.useMemo(() => boardData?.data ?? [], [boardData])
  const quickAssignTargets = React.useMemo(
    () => withMechanicAvailability(t, buildQuickAssignTargets(resourcesData), resourcesData?.mechanics ?? [], orders),
    [t, resourcesData, orders],
  )
  const completedOrders = React.useMemo(() => boardData?.completed ?? [], [boardData])

  const mechanicNameById = React.useMemo(
    () => new Map((resourcesData?.mechanics ?? []).map((mechanic) => [mechanic.id, mechanic.name])),
    [resourcesData],
  )
  const presenceByMechanicId = React.useMemo(
    () => new Map((resourcesData?.mechanics ?? []).map((mechanic) => [mechanic.id, mechanic])),
    [resourcesData],
  )
  const targetHoursById = React.useMemo(
    () => new Map((resourcesData?.mechanics ?? []).map((mechanic) => [mechanic.id, mechanic.targetHoursOnDay ?? null])),
    [resourcesData],
  )
  const handoverContext = React.useMemo(
    () => ({ orders, mechanicNameById, presenceByMechanicId }),
    [orders, mechanicNameById, presenceByMechanicId],
  )
  const {
    assign: performBoardAssign,
    pendingMoves,
    handoverRequest,
    confirmHandover,
    cancelHandover,
    bayRemovalOrderNumber,
    confirmBayRemoval,
    cancelBayRemoval,
  } = useWorkshopBoardAssignment(viewMode, handoverContext)

  const { columns, showEmptyResources, lanesAssignable } = useWorkshopBoardLanes(
    viewMode,
    resourcesData,
    orders,
    canAssign,
    urlState.partsWaiting,
  )

  const accessibility = React.useMemo(
    () => ({ announcements: createWorkshopBoardAnnouncements(orders, columns, viewMode, t) }),
    [orders, columns, viewMode, t],
  )

  const { filters, matchingIds, toggleCounts, visibleCompleted, matchCount, readyCount } = useWorkshopBoardMatches(
    orders,
    completedOrders,
    urlState,
    mechanicNameById,
  )

  const activeOrder = activeId ? orders.find((order) => order.id === activeId) ?? null : null

  const columnLabels = React.useMemo(
    () => new Map(columns.map((column) => [column.id, column.label])),
    [columns],
  )
  const dragHandlers = React.useMemo(
    () => createWorkshopBoardDragHandlers(viewMode, orders, setActiveId, performBoardAssign, columnLabels),
    [viewMode, orders, performBoardAssign, columnLabels],
  )

  return (
    <CustomerContactProvider>
      <div className="space-y-6">
        <PageHeader
          className="mb-0"
          title={t('board.title')}
          actions={<BoardViewToggle value={viewMode} onChange={setViewMode} />}
        />

        <BoardDayNav date={boardDay.date} isToday={boardDay.isToday} hrefFor={boardDay.hrefFor} />

        <BoardConnectionNotice loadedAt={boardLoadedAt} onReconnect={reloadBoard} />

        {isLoading ? (
          <WorkshopBoardLoading />
        ) : hasLoadError ? (
          <WorkshopBoardLoadError onRetry={retryLoad} />
        ) : (
          <>
            <WorkshopBoardSearchBar
              filters={filters}
              toggleCounts={toggleCounts}
              mechanicFilter={
                <WorkshopBoardMechanicFilter
                  viewMode={viewMode}
                  mechanics={mechanicNameById}
                  value={filters.mechanicId}
                  onChange={urlState.setMechanicId}
                />
              }
              matchCount={matchCount}
              readyCount={readyCount}
              noMatchHelp={<WorkshopBoardNoMatchLinks filters={filters} boardDay={boardDay} />}
              onQueryChange={urlState.setQuery}
              onToggleChange={urlState.setToggle}
              onClear={urlState.clearFilters}
            />

            {showEmptyResources && <WorkshopBoardEmptyResources mode={viewMode} />}

            <BoardNoShowProvider>
              <DndContext
                sensors={sensors}
                accessibility={accessibility}
                collisionDetection={workshopBoardCollisionDetection}
                autoScroll={workshopBoardAutoScroll}
                measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
                onDragStart={dragHandlers.onDragStart}
                onDragEnd={dragHandlers.onDragEnd}
                onDragCancel={dragHandlers.onDragCancel}
              >
                <HorizontalScrollArea
                  layout="workshop-board"
                  className={workshopBoardScrollerClassName(activeId !== null)}
                  contentClassName="gap-4"
                  ariaLabel={t('board.columnsAriaLabel')}
                >
                  {columns.map((col) => (
                    <WorkshopBoardColumn
                      key={col.id}
                      id={col.id}
                      label={col.label}
                      presence={col.presence}
                      orders={col.orders}
                      activeId={activeId}
                      matchingIds={matchingIds}
                      quickAssignTargets={quickAssignTargets}
                      assignmentHintKind={viewMode === 'mechanic' ? 'bay' : viewMode === 'bay' ? 'mechanic' : null}
                      pendingMoves={pendingMoves}
                      mechanicNameById={mechanicNameById}
                      onQuickAssign={performBoardAssign}
                      onQuickUnassign={(orderId, kind) => performBoardAssign(orderId, null, kind)}
                      canAssign={lanesAssignable}
                      targetHours={viewMode === 'mechanic' ? targetHoursById.get(col.id) : undefined}
                      loadOrders={mechanicLoadOrders(orders, col.id)}
                      headerAction={boardReassignAction(col, lanesAssignable, boardDay.date)}
                    />
                  ))}
                  <WorkshopBoardCompletedSection orders={visibleCompleted} filtered={matchCount !== null} />
                </HorizontalScrollArea>

                <DragOverlay dropAnimation={null}>
                  <WorkshopBoardDragPreview order={activeOrder} />
                </DragOverlay>
              </DndContext>
            </BoardNoShowProvider>

            <BoardHandoverDialog request={handoverRequest} onConfirm={confirmHandover} onCancel={cancelHandover} />
            <BoardBayRemovalDialog orderNumber={bayRemovalOrderNumber} onConfirm={confirmBayRemoval} onCancel={cancelBayRemoval} />
          </>
        )}
      </div>
    </CustomerContactProvider>
  )
}
