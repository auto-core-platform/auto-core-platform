import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'

import { salesOrderDetailQueryOptions } from '@/api/sales-orders'
import { registerOrderFlush } from './sales-order-edit-flush'

/** Lets the header button and Cmd+K save the pending edits of the open editor before they go on. */
export function useRegisterOrderFlush(orderId: string, flush: () => Promise<boolean>, hasUnsaved: () => boolean) {
  const queryClient = useQueryClient()
  useEffect(() =>
    registerOrderFlush(orderId, flush, {
      hasUnsaved,
      // The save has written its lines into this cache entry already.
      savedOrder: () => queryClient.ensureQueryData(salesOrderDetailQueryOptions(orderId)),
    }),
  )
}
