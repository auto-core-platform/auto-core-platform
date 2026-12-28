import type { DragEndEvent, DragStartEvent } from '@dnd-kit/core'
import type { BoardViewMode } from '@/components/workshop/BoardViewToggle'
import type { BoardAssignmentTarget, BoardOrder } from '@/api/workshop'
import { WORKSHOP_BOARD_UNASSIGNED_COLUMN_ID } from './workshop-board-announcements'

/** Column id an order currently sits in for the resource views (unassigned when it has no resource). */
function currentColumnId(order: BoardOrder | undefined, viewMode: BoardViewMode): string | null {
  if (!order) return null
  const resourceId = viewMode === 'mechanic' ? order.mechanicId : order.bayId
  return resourceId || WORKSHOP_BOARD_UNASSIGNED_COLUMN_ID
}

export function createWorkshopBoardDragHandlers(
  viewMode: BoardViewMode,
  orders: BoardOrder[],
  setActiveId: (id: string | null) => void,
  performBoardAssign: (orderId: string, target: BoardAssignmentTarget | null) => void,
  /** Column id → resource name, so the move toast names the mechanic or bay instead of its id. */
  columnLabels: ReadonlyMap<string, string> = new Map(),
  /** Status view: a drop runs the card's next step instead of assigning. */
  onStatusDrop: (orderId: string, columnId: string) => void = () => undefined,
) {
  return {
    onDragStart(event: DragStartEvent) {
      setActiveId(String(event.active.id))
    },
    onDragCancel() {
      setActiveId(null)
    },
    onDragEnd(event: DragEndEvent) {
      const { active, over } = event
      if (!over || active.id === over.id) {
        setActiveId(null)
        return
      }
      if (viewMode === 'status') {
        onStatusDrop(String(active.id), String(over.id))
        setActiveId(null)
        return
      }

      const orderId = String(active.id)
      const targetColumnId = String(over.id)
      // Dropping back into the column the order already sits in is a no-op: no request, no toast.
      if (currentColumnId(orders.find((order) => order.id === orderId), viewMode) === targetColumnId) {
        setActiveId(null)
        return
      }
      if (targetColumnId === WORKSHOP_BOARD_UNASSIGNED_COLUMN_ID) {
        performBoardAssign(orderId, null)
      } else {
        performBoardAssign(orderId, {
          kind: viewMode === 'mechanic' ? 'mechanic' : 'bay',
          id: targetColumnId,
          label: columnLabels.get(targetColumnId) ?? '',
        })
      }
      // Clear the drag only after the move is submitted, so the source column never flashes its empty state while it waits.
      setActiveId(null)
    },
  }
}
