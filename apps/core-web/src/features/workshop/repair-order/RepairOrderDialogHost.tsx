import { useEffect } from 'react'

import type { WorkshopOrder } from '@/api/types'
import { RepairOrderDialog } from './RepairOrderDialog'
import { useRepairOrderParam } from './repair-order-param'
import { canSignRepairOrder, useOrderRepairOrder } from './use-order-repair-order'

/** Opens the sign dialog from `?repairOrder=`; after the check-in only while a signature is still needed. */
export function RepairOrderDialogHost({ order }: { order: Pick<WorkshopOrder, 'id' | 'order_number' | 'status'> }) {
  const [entry, setEntry] = useRepairOrderParam()
  const { data, isFetchedAfterMount } = useOrderRepairOrder(order.id)
  const ready = Boolean(entry && data && isFetchedAfterMount)
  const wanted = canSignRepairOrder(data, order.status) && (entry !== 'check-in' || data?.needed === true)

  useEffect(() => {
    if (ready && !wanted) setEntry(null)
  }, [ready, wanted, setEntry])

  if (!ready || !wanted || !entry || !data?.draft) return null
  return (
    <RepairOrderDialog
      orderId={order.id}
      orderNumber={order.order_number}
      draft={data.draft}
      entry={entry}
      onClose={() => setEntry(null)}
    />
  )
}
