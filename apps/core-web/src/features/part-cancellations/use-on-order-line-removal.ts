import { useState } from 'react'
import type { OnOrderFilter, OnOrderPart } from '@/api/part-cancellations'
import { useOnOrderWish } from './use-on-order-wish'

/** Removing a part line that is on order asks first; any other line is removed at once. */
export function useOnOrderLineRemoval(filter: OnOrderFilter, enabled: boolean) {
  const onOrder = useOnOrderWish(filter, enabled)
  const [pending, setPending] = useState<{ parts: OnOrderPart[]; proceed: () => void } | null>(null)

  const partsOf = (lineId: string) =>
    onOrder.parts.filter((part) => part.workshopLineItemId === lineId || part.salesOrderItemId === lineId)

  const remove = (lineId: string, proceed: () => void) => {
    const parts = partsOf(lineId)
    if (parts.length === 0) proceed()
    else setPending({ parts, proceed })
  }

  const confirm = () => {
    if (!pending) return
    void onOrder.send(pending.parts)
    pending.proceed()
    setPending(null)
  }

  return {
    remove,
    isOnOrder: (lineId: string) => partsOf(lineId).length > 0,
    dialog: {
      parts: pending?.parts ?? [],
      wish: onOrder.wish,
      onWishChange: onOrder.setWish,
      onClose: () => setPending(null),
      onConfirm: confirm,
    },
  }
}
