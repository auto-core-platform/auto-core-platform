import * as React from 'react'
import { useTranslation } from 'react-i18next'
import type { BoardAssignmentTarget, BoardOrder } from '@/api/workshop'
import type { BoardViewMode } from '@/components/workshop/BoardViewToggle'
import { useDndSensors } from '@/hooks/useDndSensors'
import { useWorkshopBoardNextStep } from './useWorkshopBoardNextStep'
import { createWorkshopBoardAnnouncements } from './workshop-board-announcements'
import { createWorkshopBoardDragHandlers } from './workshop-board-drag-handlers'
import type { WorkshopBoardColumnModel } from './workshop-board-model'

/** Drag and drop of the board: a drop assigns a resource, in the status view it runs the card's next step. */
export function useWorkshopBoardDrag(
  viewMode: BoardViewMode,
  orders: BoardOrder[],
  columns: WorkshopBoardColumnModel[],
  performBoardAssign: (orderId: string, target: BoardAssignmentTarget | null) => void,
) {
  const { t } = useTranslation('workshop')
  const [activeId, setActiveId] = React.useState<string | null>(null)
  const sensors = useDndSensors()
  const nextStep = useWorkshopBoardNextStep(viewMode, orders)
  const { onStatusDrop } = nextStep

  const accessibility = React.useMemo(
    () => ({ announcements: createWorkshopBoardAnnouncements(orders, columns, viewMode, t) }),
    [orders, columns, viewMode, t],
  )
  const columnLabels = React.useMemo(
    () => new Map(columns.map((column) => [column.id, column.label])),
    [columns],
  )
  const dragHandlers = React.useMemo(
    () =>
      createWorkshopBoardDragHandlers(viewMode, orders, setActiveId, performBoardAssign, columnLabels, onStatusDrop),
    [viewMode, orders, performBoardAssign, columnLabels, onStatusDrop],
  )
  const activeOrder = activeId ? orders.find((order) => order.id === activeId) ?? null : null

  return { sensors, accessibility, activeId, activeOrder, dragHandlers, nextStep }
}
