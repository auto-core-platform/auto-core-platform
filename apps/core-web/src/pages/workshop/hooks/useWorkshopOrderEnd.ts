import type { WorkshopOrder } from '@/api/types'
import { useIntakeUndo } from './useIntakeUndo'
import { useReopenCancelled } from './useReopenCancelledOrder'
import { useWorkshopOrderAbort } from './useWorkshopOrderAbort'
import { hasOrderStagedParts, useWorkshopOrderCancel } from './useWorkshopOrderCancel'

/**
 * The ways an order ends early: cancel before work starts, stop work afterwards (AUT-3202), or take the intake of an
 * appointment back (AUT-3915).
 */
export function useWorkshopOrderEnd(order: Pick<WorkshopOrder, 'id' | 'tasks' | 'status' | 'intakeUndoOffered'>) {
  const staged = hasOrderStagedParts(order)
  const intakeUndo = useIntakeUndo(order.id)
  const reopen = useReopenCancelled()
  return {
    reopenCancelled: () => void reopen(order.id),
    cancel: useWorkshopOrderCancel(order.id, staged, false, { order, run: intakeUndo.undo }),
    abort: useWorkshopOrderAbort(order.id, staged),
    intakeUndo,
  }
}
