import { useNavigate, useSearchParams } from 'react-router-dom'
import type { WorkshopPickQueueRow } from './pick-queue-row'

/** The open order, kept in the address so that a reload reopens the window (AUT-4082). */
const PICK_ORDER_PARAM = 'pick'

/** What opening a pick queue row does, and the state of the pick drawer. */
export function usePickQueueDrawer() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const activeOrderId = searchParams.get(PICK_ORDER_PARAM)
  const isOpen = activeOrderId !== null

  const setActiveOrderId = (orderId: string | null) => {
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current)
        if (orderId) next.set(PICK_ORDER_PARAM, orderId)
        else next.delete(PICK_ORDER_PARAM)
        return next
      },
      { replace: true },
    )
  }

  const openRow = (row: Pick<WorkshopPickQueueRow, 'id' | 'stage'>) => {
    // A box to put back is handled on the order itself (return the staged parts there).
    if (row.stage === 'RETURN') {
      navigate(`/workshop/orders/${row.id}`)
      return
    }
    setActiveOrderId(row.id)
  }

  const onOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) setActiveOrderId(null)
  }

  return { activeOrderId, isOpen, openRow, onOpenChange }
}
