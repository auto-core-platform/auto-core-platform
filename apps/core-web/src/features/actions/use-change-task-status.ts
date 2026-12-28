import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'

import type { WorkshopTaskStatus } from '@/api/types'
import { useUpdateWorkshopTask } from '@/api/workshop'
import { estimateApprovalGate } from '@/features/workshop/estimate-approval-gate'
import { confirmFinishForTaskStatus } from '@/features/workshop/finish-order-gate'
import { askStockPrepFeeCosts } from '@/features/workshop/stock-prep-fee-costs'
import { runUpdateWorkshopOrderTaskStatus } from './work-order-row-actions'

/**
 * Task status change outside the order page (row menu, command palette, board): the same finish dialog, estimate
 * gate, fee cost and running labor questions as on the order.
 */
export function useChangeTaskStatus() {
  const { t } = useTranslation('workshop')
  const updateTask = useUpdateWorkshopTask()

  return useCallback(
    async (
      orderId: string,
      taskId: string,
      status: WorkshopTaskStatus,
      previousStatus?: WorkshopTaskStatus,
    ): Promise<void> => {
      // Completing the last task finishes the order: ask first, like the order page (AUT-2026).
      const choice = await confirmFinishForTaskStatus({ orderId, taskId, status })
      if (!choice) return
      const run = async (reasonText?: string): Promise<void> => {
        await runUpdateWorkshopOrderTaskStatus(
          orderId,
          taskId,
          status,
          updateTask.mutateAsync,
          t,
          previousStatus,
          {
            reason: reasonText,
            onFeeCostMissing: (resume) => askStockPrepFeeCosts(orderId, resume),
            // The server refused: the shared warning offers the options (AUT-2023).
            onNotApproved: (estimateNumber) =>
              void estimateApprovalGate.request({
                orderId,
                estimateNumber,
                resume: (text) => run(text ?? ''),
              }),
          },
          choice.notifyCustomer,
          undefined,
          choice.safetyDefectAnswer,
        )
      }
      await run(choice.estimateOverrideReason)
    },
    [t, updateTask],
  )
}
