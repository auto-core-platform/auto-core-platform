import type { WorkshopOrder } from '@/api/types'
import { useWorkshopOrderAbort } from './useWorkshopOrderAbort'
import { hasOrderStagedParts, useWorkshopOrderCancel } from './useWorkshopOrderCancel'

/** The two ways an order ends early: cancel before work starts, stop work afterwards (AUT-3202). */
export function useWorkshopOrderEnd(order: Pick<WorkshopOrder, 'id' | 'tasks'>) {
  const staged = hasOrderStagedParts(order)
  return {
    cancel: useWorkshopOrderCancel(order.id, staged),
    abort: useWorkshopOrderAbort(order.id, staged),
  }
}
