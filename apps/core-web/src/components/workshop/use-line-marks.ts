import { useCallback } from 'react'
import { useConfirmWorkshopLineFitment, useSetWorkshopLineFree } from '@/api/workshop/line-marks'
import { attemptArrangement } from './use-line-arrangement'
import { canBeFree } from './line-mark-rules'
import type { TaskLineItem } from './TaskLineItemEditor'

/** What a line row offers about its two marks. */
export interface LineMarks {
  canToggleFree: boolean
  toggleFree: () => void
  confirmFitment: () => void
  pending: boolean
}

/** AUT-4775: the two steps, for the rows and for Cmd+K, which names task and line itself. */
export function useLineMarkSteps(orderId: string) {
  const free = useSetWorkshopLineFree()
  const fitment = useConfirmWorkshopLineFitment()
  const { mutateAsync: setFree } = free
  const { mutateAsync: confirm } = fitment
  return {
    pending: free.isPending || fitment.isPending,
    setLineFree: useCallback(
      (taskId: string, lineId: string, freeOfCharge: boolean) =>
        attemptArrangement(() => setFree({ orderId, taskId, lineId, freeOfCharge })),
      [orderId, setFree],
    ),
    confirmFitment: useCallback(
      (taskId: string, lineId: string, itemNo: string) => attemptArrangement(() => confirm({ orderId, taskId, lineId, itemNo })),
      [confirm, orderId],
    ),
  }
}

export function useLineMarks(orderId: string, taskId: string) {
  const { pending, setLineFree, confirmFitment } = useLineMarkSteps(orderId)

  return (line: TaskLineItem): LineMarks => ({
    canToggleFree: !pending && canBeFree(line),
    toggleFree: () => void setLineFree(taskId, line.id, !line.isFreeOfCharge),
    confirmFitment: () => void confirmFitment(taskId, line.id, line.itemNo),
    pending,
  })
}
