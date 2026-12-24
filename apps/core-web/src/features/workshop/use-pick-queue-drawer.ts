import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { WorkshopPickQueueRow } from './pick-queue-row'

/** What opening a pick queue row does, and the state of the pick drawer. */
export function usePickQueueDrawer() {
  const navigate = useNavigate()
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null)
  const [isOpen, setIsOpen] = useState(false)

  const openRow = (row: Pick<WorkshopPickQueueRow, 'id' | 'stage'>) => {
    // A box to put back is handled on the order itself (return the staged parts there).
    if (row.stage === 'RETURN') {
      navigate(`/workshop/orders/${row.id}`)
      return
    }
    setActiveOrderId(row.id)
    setIsOpen(true)
  }

  const onOpenChange = (nextOpen: boolean) => {
    setIsOpen(nextOpen)
    if (!nextOpen) setActiveOrderId(null)
  }

  return { activeOrderId, isOpen, openRow, onOpenChange }
}
