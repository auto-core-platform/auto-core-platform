import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import {
  DndContext,
  DragOverlay,
} from '@dnd-kit/core'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { PageHeader } from '@/components/layout/PageHeader'
import { HorizontalScrollArea } from '@/components/ui/horizontal-scroll-area'
import { CardSkeleton } from '@/components/ui/skeleton-presets'
import { WorkshopOrderCardOverlay } from '@/components/workshop/WorkshopOrderCard'
import { BoardViewToggle } from '@/components/workshop/BoardViewToggle'
import type { BoardViewMode } from '@/components/workshop/BoardViewToggle'
import { useDndSensors } from '@/hooks/useDndSensors'
import { createWorkshopBoardAnnouncements } from './workshop-board-announcements'
import { WorkshopBoardColumn } from './WorkshopBoardColumn'
import { WorkshopBoardEmptyResources } from './WorkshopBoardEmptyResources'
import { WorkshopBoardLoadError } from '@/components/workshop/WorkshopBoardLoadError'
import { createWorkshopBoardDragHandlers } from './workshop-board-drag-handlers'
import {
  buildQuickAssignTargets,
  buildWorkshopBoardColumns,
  buildWorkshopBoardStatusColumns,
} from './workshop-board-model'
import {
  readWorkshopBoardViewMode,
  WORKSHOP_BOARD_VIEW_MODE_KEY,
  WORKSHOP_BOARD_VIEW_PARAM,
} from './workshop-board-view-mode'
import { BoardDayNav } from './BoardDayNav'
import { useBoardDay } from './useBoardDay'
import { useWorkshopBoardData } from './useWorkshopBoardData'
import { useWorkshopBoardAssignment } from './useWorkshopBoardAssignment'
import { BoardHandoverDialog } from './BoardHandoverDialog'

export default function WorkshopBoard() {
  const { t } = useTranslation('workshop')
  const [searchParams, setSearchParams] = useSearchParams()
  const viewMode = readWorkshopBoardViewMode(searchParams.get(WORKSHOP_BOARD_VIEW_PARAM))
  const setViewMode = React.useCallback(
    (mode: BoardViewMode) =>
      setSearchParams(
        (previous) => {
          const next = new URLSearchParams(previous)
          next.set(WORKSHOP_BOARD_VIEW_PARAM, mode)
          return next
        },
        { replace: true },
      ),
    [setSearchParams],
  )
  const [activeId, setActiveId] = React.useState<string | null>(null)

  React.useEffect(() => {
    try {
      window.localStorage.setItem(WORKSHOP_BOARD_VIEW_MODE_KEY, viewMode)
    } catch {
      // ignore
    }
  }, [viewMode])

  const boardDay = useBoardDay()
  const { resourcesData, boardData, isLoading, hasLoadError, retryLoad } = useWorkshopBoardData(
    boardDay.date,
    viewMode === 'status',
  )
  const sensors = useDndSensors()
  const canAssign = can(useAccess(), 'workshop.board.assign')

  const quickAssignTargets = React.useMemo(
    () => buildQuickAssignTargets(resourcesData),
    [resourcesData],
  )

  const resources = React.useMemo(
    () =>
      viewMode === 'mechanic'
        ? (resourcesData?.mechanics ?? [])
        : viewMode === 'bay'
          ? (resourcesData?.bays ?? [])
          : [],
    [resourcesData, viewMode],
  )

  const orders = React.useMemo(() => boardData?.data ?? [], [boardData])

  const mechanicNameById = React.useMemo(
    () => new Map((resourcesData?.mechanics ?? []).map((mechanic) => [mechanic.id, mechanic.name])),
    [resourcesData],
  )
  const handoverContext = React.useMemo(() => ({ orders, mechanicNameById }), [orders, mechanicNameById])
  const {
    assign: performBoardAssign,
    pendingMoves,
    handoverRequest,
    confirmHandover,
    cancelHandover,
  } = useWorkshopBoardAssignment(viewMode, handoverContext)

  const columns = React.useMemo(
    () =>
      viewMode === 'status'
        ? buildWorkshopBoardStatusColumns(orders, (id) => t(`board.statusColumns.${id}`))
        : buildWorkshopBoardColumns(
            viewMode,
            resources,
            orders,
            t('board.unassigned'),
            t('board.reassign.title'),
          ),
    [resources, orders, viewMode, t],
  )

  const accessibility = React.useMemo(
    () => ({ announcements: createWorkshopBoardAnnouncements(orders, columns, viewMode, t) }),
    [orders, columns, viewMode, t],
  )

  const activeOrder = activeId ? orders.find((order) => order.id === activeId) ?? null : null

  const dragHandlers = React.useMemo(
    () => createWorkshopBoardDragHandlers(viewMode, setActiveId, performBoardAssign),
    [viewMode, performBoardAssign],
  )

  return (
    <div className="space-y-6">
      <PageHeader
        className="mb-0"
        title={t('board.title')}
        actions={<BoardViewToggle value={viewMode} onChange={setViewMode} />}
      />

      <BoardDayNav date={boardDay.date} isToday={boardDay.isToday} hrefFor={boardDay.hrefFor} />

      {isLoading ? (
        <div role="status" aria-busy="true" className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <span className="sr-only">{t('board.loading')}</span>
          {Array.from({ length: 4 }, (_, index) => (
            <CardSkeleton key={index} lines={4} />
          ))}
        </div>
      ) : hasLoadError ? (
        <WorkshopBoardLoadError onRetry={retryLoad} />
      ) : (
        <>
          {viewMode !== 'status' && resources.length === 0 && <WorkshopBoardEmptyResources mode={viewMode} />}

          <DndContext
            sensors={sensors}
            accessibility={accessibility}
            onDragStart={dragHandlers.onDragStart}
            onDragEnd={dragHandlers.onDragEnd}
            onDragCancel={dragHandlers.onDragCancel}
          >
            <HorizontalScrollArea
              layout="workshop-board"
              contentClassName="gap-4"
              ariaLabel={t('board.columnsAriaLabel')}
            >
              {columns.map((col) => (
                <WorkshopBoardColumn
                  key={col.id}
                  id={col.id}
                  label={col.label}
                  orders={col.orders}
                  activeId={activeId}
                  quickAssignTargets={quickAssignTargets}
                  pendingMoves={pendingMoves}
                  mechanicNameById={mechanicNameById}
                  onQuickAssign={performBoardAssign}
                  canAssign={canAssign && viewMode !== 'status'}
                />
              ))}
            </HorizontalScrollArea>

            <DragOverlay dropAnimation={null}>
              {activeOrder ? (
                <div className="w-[min(17rem,100vw-3rem)]">
                  <WorkshopOrderCardOverlay order={activeOrder} />
                </div>
              ) : null}
            </DragOverlay>
          </DndContext>

          <BoardHandoverDialog request={handoverRequest} onConfirm={confirmHandover} onCancel={cancelHandover} />
        </>
      )}
    </div>
  )
}
