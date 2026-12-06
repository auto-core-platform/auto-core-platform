import type { DragEndEvent, DragStartEvent } from '@dnd-kit/core'
import type { BoardViewMode } from '@/components/workshop/BoardViewToggle'
import type { BoardAssignmentTarget } from '@/api/workshop'
import {
  WORKSHOP_BOARD_REASSIGN_COLUMN_ID,
  WORKSHOP_BOARD_UNASSIGNED_COLUMN_ID,
} from './workshop-board-announcements'

export function createWorkshopBoardDragHandlers(
  viewMode: BoardViewMode,
  setActiveId: (id: string | null) => void,
  performBoardAssign: (orderId: string, target: BoardAssignmentTarget | null) => void,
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

      const orderId = String(active.id)
      const targetColumnId = String(over.id)
      if (targetColumnId === WORKSHOP_BOARD_REASSIGN_COLUMN_ID) {
        // The catch-all column is not a drop target; the card stays where it is.
        setActiveId(null)
        return
      }
      if (targetColumnId === WORKSHOP_BOARD_UNASSIGNED_COLUMN_ID) {
        performBoardAssign(orderId, null)
      } else {
        performBoardAssign(orderId, {
          kind: viewMode === 'mechanic' ? 'mechanic' : 'bay',
          id: targetColumnId,
          label: targetColumnId,
        })
      }
      // Clear the drag only after the move is submitted, so the source column never flashes its empty state while it waits.
      setActiveId(null)
    },
  }
}
