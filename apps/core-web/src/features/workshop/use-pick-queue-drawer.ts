import { useLayoutEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useDataTableUrl } from '@/hooks/use-data-table-url'
import type { WorkshopPickQueueRow } from './pick-queue-row'

/** The open order, kept in the address so that a reload reopens the window (AUT-4082). */
const PICK_ORDER_PARAM = 'pick'

/** What opening a pick queue row does, and the state of the pick drawer. */
export function usePickQueueDrawer() {
  const navigate = useNavigate()
  // Writes from the latest address, and not at all once the browser left the list.
  const { searchParams, updateSearch } = useDataTableUrl()
  const activeOrderId = searchParams.get(PICK_ORDER_PARAM)
  const isOpen = activeOrderId !== null

  const isMounted = useRef(false)
  useLayoutEffect(() => {
    isMounted.current = true
    return () => {
      isMounted.current = false
    }
  }, [])

  const openRow = (row: Pick<WorkshopPickQueueRow, 'id' | 'stage'>) => {
    // A box to put back is handled on the order itself (return the staged parts there).
    if (row.stage === 'RETURN') {
      navigate(`/workshop/orders/${row.id}`)
      return
    }
    updateSearch((current) => {
      const next = new URLSearchParams(current)
      next.set(PICK_ORDER_PARAM, row.id)
      return { next, replace: true }
    })
  }

  // A booking may close the drawer long after it was confirmed: the callback of that render still names the booked
  // order, and only that one is removed from the address.
  const onOpenChange = (nextOpen: boolean) => {
    if (nextOpen || !isMounted.current) return
    updateSearch((current) => {
      const next = new URLSearchParams(current)
      if (next.get(PICK_ORDER_PARAM) === activeOrderId) next.delete(PICK_ORDER_PARAM)
      return { next, replace: true }
    })
  }

  return { activeOrderId, isOpen, openRow, onOpenChange }
}
