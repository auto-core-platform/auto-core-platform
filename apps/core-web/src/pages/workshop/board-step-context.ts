import { createContext, useContext } from 'react'
import type { BoardOrder } from '@/api/workshop'
import type { BoardNextStep } from './workshop-board-next-step'

export interface BoardStepContextValue {
  /** The step the member may run for this card, else null. */
  offered: (order: BoardOrder) => BoardNextStep | null
  /** Status view: a card with a step can be dragged, also without assign permission. */
  draggable: (order: BoardOrder) => boolean
  run: (order: BoardOrder) => void
}

/** Without a board around it, a card offers no step. */
export const BoardStepContext = createContext<BoardStepContextValue>({
  offered: () => null,
  draggable: () => false,
  run: () => undefined,
})

export function useBoardStep() {
  return useContext(BoardStepContext)
}
