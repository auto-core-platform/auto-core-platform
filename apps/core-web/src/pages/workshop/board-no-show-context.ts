import { createContext } from 'react'

export type BoardNoShowAction = 'move' | 'arrived' | 'cancel'

/** Opens the dialog of a no-show card. Without a provider the card has no menu. */
export const BoardNoShowContext = createContext<((orderId: string, action: BoardNoShowAction) => void) | undefined>(
  undefined,
)
