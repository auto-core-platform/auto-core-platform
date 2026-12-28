import { useCallback, useState } from 'react'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useCounterDemand } from '@/api/counter-parts'

/** What the site has to buy for one sales order, and the dialog that does it. */
export function useCounterOrdering(orderId: string, enabled = true) {
  const access = useAccess()
  const mayOrder = can(access, 'parts.requisition.purchase')
  const { data, refetch } = useCounterDemand(mayOrder && enabled)
  const [open, setOpen] = useState(false)
  const lines = (data ?? []).filter((line) => line.salesOrderId === orderId)
  const openDialog = useCallback(() => setOpen(true), [])
  /** After the order was confirmed: only then the site has a demand for it. */
  const openWithFreshDemand = useCallback(async () => {
    const { data: fresh } = await refetch()
    if (fresh?.some((line) => line.salesOrderId === orderId)) setOpen(true)
  }, [refetch, orderId])
  return { mayOrder, lines, open, setOpen, openDialog, openWithFreshDemand }
}

export type CounterOrdering = ReturnType<typeof useCounterOrdering>
