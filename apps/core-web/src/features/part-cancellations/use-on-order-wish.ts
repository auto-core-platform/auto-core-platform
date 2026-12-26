import { useCallback, useState } from 'react'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { can } from '@/access/access'
import {
  useOnOrderParts,
  useSendCancellationWish,
  type OnOrderFilter,
  type OnOrderPart,
  type PartCancellationWish,
} from '@/api/part-cancellations'
import { getErrorMessage } from '@/lib/error-utils'

const NONE: OnOrderPart[] = []

/** The parts on order behind a job, line or customer order, and the advisor's wish for them. */
export function useOnOrderWish(filter: OnOrderFilter, enabled: boolean) {
  const access = useAccess()
  const query = useOnOrderParts(filter, enabled && can(access, 'parts.requisition.read'))
  const [wish, setWish] = useState<PartCancellationWish>('CANCEL')
  const { mutateAsync } = useSendCancellationWish()

  /** Only a hint for the parts department: a failure is shown but never stops the cancellation. */
  const send = useCallback(
    async (parts: OnOrderPart[]) => {
      // A draft the supplier never saw is changed by the cancellation itself.
      const ids = parts.filter((part) => part.state !== 'DRAFT').map((part) => part.purchaseOrderItemId)
      if (ids.length === 0) return
      try {
        await mutateAsync({ purchaseOrderItemIds: ids, wish })
      } catch (error: unknown) {
        toast.error(getErrorMessage(error))
      }
    },
    [mutateAsync, wish],
  )

  return { parts: query.data ?? NONE, wish, setWish, send }
}
