import { useEffect } from 'react'
import type { CancelReason } from '@/api/workshop'
import type { WorkshopOrder } from '@/api/types'
import { hasOrderStagedParts, useWorkshopOrderCancel } from '../hooks/useWorkshopOrderCancel'
import { OrderCancelDialog } from './OrderCancelDialog'

/** The cancel confirmation for an order opened from a card, with the reason already picked. */
export function OrderCancelStep({
  order,
  reason,
  onClose,
}: {
  order: WorkshopOrder
  reason: CancelReason
  onClose: () => void
}) {
  const cancel = useWorkshopOrderCancel(order.id, hasOrderStagedParts(order), true, undefined, reason)
  useEffect(() => {
    if (!cancel.open) onClose()
  }, [cancel.open, onClose])
  return <OrderCancelDialog cancel={cancel} />
}
