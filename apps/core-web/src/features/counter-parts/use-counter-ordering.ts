import { useCallback, useState } from 'react'
import { toast } from 'sonner'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useCounterDemand } from '@/api/counter-parts'
import { useCounterTexts } from './use-counter-texts'

/** What the site has to buy for one sales order, and the dialog that does it. */
export function useCounterOrdering(orderId: string, enabled = true) {
  const access = useAccess()
  const mayOrder = can(access, 'parts.requisition.purchase')
  const { t } = useCounterTexts()
  const { data, isLoading, refetch } = useCounterDemand(mayOrder && enabled)
  const [open, setOpen] = useState(false)
  const lines = (data ?? []).filter((line) => line.salesOrderId === orderId)
  const openDialog = useCallback(() => setOpen(true), [])
  /** After the order was confirmed: only then the site has a demand for it. Without one it says that nothing was prepared. */
  const openWithFreshDemand = useCallback(async () => {
    // A failed request still carries the lines of the one before.
    const { data: fresh, isError } = await refetch()
    if (!isError && fresh?.some((line) => line.salesOrderId === orderId)) setOpen(true)
    else toast.error(t('counterParts.notPrepared'))
  }, [refetch, orderId, t])
  return { mayOrder, loading: isLoading, lines, open, setOpen, openDialog, openWithFreshDemand }
}

export type CounterOrdering = ReturnType<typeof useCounterOrdering>
