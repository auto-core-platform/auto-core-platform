import { useRef, useState } from 'react'
import { getErrorBody, getErrorCode, VEHICLE_HAS_ACTIVE_ORDER_CODE } from '@/lib/error-utils'

/** The create field for open orders the advisor confirmed (AUT-4395); absent while nothing was confirmed. */
export function confirmedOrdersPayload(orderIds: string[]): { confirmedOpenOrderIds?: string[] } {
  return orderIds.length > 0 ? { confirmedOpenOrderIds: orderIds } : {}
}

export type SecondOrderConflict = { orderId: string; orderNumber: string }

/**
 * AUT-4395: a create refused because of an open order becomes a warning the advisor can confirm. `contextKey` names
 * what was submitted, so the warning goes when the vehicle or the time changes.
 */
export function useSecondOrderWarning(contextKey: string) {
  const confirmedRef = useRef<string[]>([])
  const [state, setState] = useState<(SecondOrderConflict & { contextKey: string }) | null>(null)
  const warning = state?.contextKey === contextKey ? state : null
  return {
    warning,
    payload: () => confirmedOrdersPayload(confirmedRef.current),
    clear: () => setState(null),
    reset: () => {
      confirmedRef.current = []
      setState(null)
    },
    /** True when the error is the open-order refusal and is now shown as the warning. */
    capture: (error: unknown): boolean => {
      const body = getErrorBody(error)
      if (getErrorCode(error) !== VEHICLE_HAS_ACTIVE_ORDER_CODE || !body?.orderId) return false
      setState({ orderId: body.orderId, orderNumber: body.orderNumber ?? '', contextKey })
      return true
    },
    confirm: () => {
      if (warning) confirmedRef.current = [...confirmedRef.current, warning.orderId]
      setState(null)
    },
  }
}
