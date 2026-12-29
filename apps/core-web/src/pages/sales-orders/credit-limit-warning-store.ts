import { useSyncExternalStore } from 'react'
import { normalizeApiError } from '@/api/api-error'
import type { SalesOrder } from '@/api/types'

/**
 * AUT-4520: the step the server answered with "credit limit exceeded"; amounts come formatted. Without a `status`
 * the step was "create invoice".
 */
export type CreditLimitWarning = {
  orderId: string
  status?: SalesOrder['status']
  /** AUT-3373: "create invoice" was for the in-stock quantities only. */
  partial?: boolean
  /** What follows the refused step once it went through with a reason. */
  onDone?: () => Promise<void>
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

/** The server's refusal as a warning; false for every other error. */
export function openCreditLimitWarning(error: unknown, step: Pick<CreditLimitWarning, 'orderId' | 'status' | 'partial' | 'onDone'>): boolean {
  const apiError = normalizeApiError(error)
  if (apiError?.code !== 'CUSTOMER_CREDIT_LIMIT_EXCEEDED') return false
  const { limit = '', used = '', documentAmount = '' } = apiError.params
  setCreditLimitWarning({ ...step, limit, used, documentAmount })
  return true
}

/** A status step can start on the detail page, a list row or Strg+K; one dialog serves all of them. */
export const useCreditLimitWarning = () => useSyncExternalStore(subscribe, () => current)
