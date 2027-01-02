import { useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'

import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

/** `?repairOrder=` on the order page opens the dialog; the value says from where the customer signs. */
export const REPAIR_ORDER_PARAM = 'repairOrder'
export type RepairOrderEntry = 'check-in' | 'tablet'

/** Where the check-in goes once it is completed: with a signing customer on to the repair order. */
export function orderPathAfterCheckIn(orderId: string, customerAbsent: boolean): string {
  const path = APP_ROUTE_PATHS.workshopOrderDetail.replace(':id', orderId)
  return customerAbsent ? path : `${path}?${REPAIR_ORDER_PARAM}=check-in`
}

export function useRepairOrderParam(): [RepairOrderEntry | null, (entry: RepairOrderEntry | null) => void] {
  const [params, setParams] = useSearchParams()
  const value = params.get(REPAIR_ORDER_PARAM)
  const set = useCallback(
    (entry: RepairOrderEntry | null) =>
      setParams(
        (previous) => {
          const next = new URLSearchParams(previous)
          if (entry) next.set(REPAIR_ORDER_PARAM, entry)
          else next.delete(REPAIR_ORDER_PARAM)
          return next
        },
        { replace: true },
      ),
    [setParams],
  )
  return [value === 'check-in' || value === 'tablet' ? value : null, set]
}
