import { useSyncExternalStore } from 'react'
import type { SalesOrder } from '@/api/types'

/** AUT-4520: the step the server answered with "credit limit exceeded"; amounts come formatted. */
export type CreditLimitWarning = {
  orderId: string
  status: SalesOrder['status']
  limit: string
  used: string
  documentAmount: string
}

let current: CreditLimitWarning | null = null
const listeners = new Set<() => void>()

export function setCreditLimitWarning(next: CreditLimitWarning | null): void {
  current = next
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** A status step can start on the detail page, a list row or Strg+K; one dialog serves all of them. */
export const useCreditLimitWarning = () => useSyncExternalStore(subscribe, () => current)
