import { useCallback, useState } from 'react'
import { fetchLatestWorkshopOrder } from '@/api/workshop'
import { getErrorCode } from '@/lib/error-utils'
import { ORDER_FIELD_STALE_CODE, readOrderField, type OrderFieldConflict } from '../order-field-conflict'

/** Refused saves waiting for a decision; every own value is kept until the user chooses (AUT-4018). */
export function useOrderFieldConflicts(orderId: string) {
  const [conflicts, setConflicts] = useState<OrderFieldConflict[]>([])

  /** True when the error was a concurrent change and is handled here; other errors belong to the caller. */
  const capture = useCallback(
    async (error: unknown, edit: Omit<OrderFieldConflict, 'theirs'>): Promise<boolean> => {
      if (getErrorCode(error) !== ORDER_FIELD_STALE_CODE) return false
      const theirs = readOrderField(await fetchLatestWorkshopOrder(orderId), edit.field)
      // Already stored as typed (e.g. a repeated request): nothing to decide.
      if (theirs !== edit.mine) {
        setConflicts((current) => [...current.filter((conflict) => conflict.field !== edit.field), { ...edit, theirs }])
      }
      return true
    },
    [orderId],
  )

  const close = useCallback((field: OrderFieldConflict['field']) => {
    setConflicts((current) => current.filter((conflict) => conflict.field !== field))
  }, [])

  return { conflicts, capture, close }
}
