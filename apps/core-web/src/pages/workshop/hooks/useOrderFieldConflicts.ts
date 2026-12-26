import { useCallback, useEffect } from 'react'
import { fetchLatestWorkshopOrder } from '@/api/workshop'
import type { WorkshopOrder } from '@/api/types'
import { getErrorCode } from '@/lib/error-utils'
import { ORDER_FIELD_STALE_CODE, TASK_NOTES_STALE_CODE, readOrderField, type OrderFieldConflict } from '../order-field-conflict'
import { openOrderConflictView, removeOrderFieldConflict, useStoredOrderFieldConflicts } from '../order-field-conflict-store'
import { useReportOrderFieldConflict } from './useReportOrderFieldConflict'

/** Refused saves of this order; every own value is kept until the user chooses (AUT-4018). */
export function useOrderFieldConflicts(order: Pick<WorkshopOrder, 'id' | 'order_number'>) {
  const orderId = order.id
  const conflicts = useStoredOrderFieldConflicts(orderId)
  const report = useReportOrderFieldConflict(order)

  useEffect(() => openOrderConflictView(orderId), [orderId])

  /**
   * True when the error was a concurrent change and is kept here. False leaves it to the caller's failure message,
   * also when the new version cannot be loaded.
   */
  const capture = async (error: unknown, edit: Omit<OrderFieldConflict, 'theirs'>): Promise<boolean> => {
    const staleCode = edit.field === 'mechanicNotes' ? TASK_NOTES_STALE_CODE : ORDER_FIELD_STALE_CODE
    if (getErrorCode(error) !== staleCode) return false
    let theirs: string | null
    try {
      theirs = readOrderField(await fetchLatestWorkshopOrder(orderId), edit.field, edit.taskId)
    } catch {
      return false
    }
    // Already stored as typed (e.g. a repeated request): nothing to decide.
    if (theirs !== edit.mine) report({ ...edit, theirs })
    return true
  }

  const close = useCallback(
    (conflict: OrderFieldConflict) => removeOrderFieldConflict(orderId, conflict),
    [orderId],
  )

  return { conflicts, capture, close, report }
}
