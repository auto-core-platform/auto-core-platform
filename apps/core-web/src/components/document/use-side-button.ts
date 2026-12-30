import { useContext } from 'react'
import { CardPlaceContext } from '@/lib/utils'
import { SIDE_ACTION } from './SideCardHeader'

/** For a card that is used both on its own and in a side panel: whether it stands in the panel, and how big its buttons are there. */
export function useSideButton(ownClassName = 'min-h-11') {
  const isSide = useContext(CardPlaceContext) === 'side'
  return { isSide, button: isSide ? { className: SIDE_ACTION, size: 'sm' as const } : { className: ownClassName } }
}
