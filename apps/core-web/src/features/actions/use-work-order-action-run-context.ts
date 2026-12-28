import { estimateApprovalGate } from '@/features/workshop/estimate-approval-gate'
import { useCallback, useMemo } from 'react'
import { confirmFinishForTaskStatus } from '@/features/workshop/finish-order-gate'
import { askStockPrepFeeCosts } from '@/features/workshop/stock-prep-fee-costs'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import type { WorkshopTaskStatus } from '@/api/types'
import {
  useAssignBoard,
  useGenerateWorkshopPdf,
  useUpdateWorkshopOrder,
  useUpdateWorkshopTask,
  useWorkshopResources,
} from '@/api/workshop'
import { boardAbsentAssignedMessage } from '@/pages/workshop/workshop-board-presence'
import {
  runAssignWorkshopOrderMechanic,
  runRescheduleWorkshopOrder,
  runUpdateWorkshopOrderTaskStatus,
  type WorkshopOrderRescheduleRequest,
  type WorkshopOrderRowActionContext,
} from './work-order-row-actions'
import { useLoanerRunHandlers } from './use-loaner-run-handlers'
import {
  getUndoEligibleEntry,
  runLatestEligibleUndoFromShortcut,
} from '@/features/interaction/undo-eligible-entry-store'

/**
 * Everything the work order registry actions need to run: navigation, the PDF job, the active mechanics and the
 * mechanic/task mutations. The command palette and the peek sheet share it, so both offer the same actions.
 */
export function useWorkOrderActionRunContext(): WorkshopOrderRowActionContext {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const generatePdf = useGenerateWorkshopPdf()
  const assignBoard = useAssignBoard()
  const updateOrder = useUpdateWorkshopOrder()
  const updateTask = useUpdateWorkshopTask()
  const workshopResourcesQuery = useWorkshopResources()
  const { cancelLoanerBooking, markLoanerNoShow } = useLoanerRunHandlers()

  const mechanics = useMemo(
    () =>
      workshopResourcesQuery?.data?.mechanics
        ?.filter((mechanic) => mechanic.isActive)
        .map((mechanic) => ({
          id: mechanic.id,
          name: mechanic.name,
          presence: mechanic,
        })) ?? [],
    [workshopResourcesQuery?.data],
  )

  const assignMechanic = useCallback(
    async (
      orderId: string,
      mechanicId: string | null,
      currentMechanicId: string | null,
      order?: { scheduledStartAt?: string | null },
    ) => {
      const target = mechanics.find((mechanic) => mechanic.id === mechanicId)
      await runAssignWorkshopOrderMechanic(orderId, mechanicId, currentMechanicId, assignBoard.mutateAsync, t, {
        to: target?.name ?? null,
        absentHint: target ? boardAbsentAssignedMessage(t, target.name, target.presence, order) : null,
      })
    },
    [assignBoard, mechanics, t],
  )

  const updateTaskStatus = useCallback(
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

  const reschedule = useCallback(
    async (request: WorkshopOrderRescheduleRequest) => {
      await runRescheduleWorkshopOrder(request, updateOrder.mutateAsync, t)
    },
    [t, updateOrder],
  )

  return useMemo(
    () => ({
      navigate,
      generatePdf,
      t,
      mechanics,
      assignMechanic,
      updateTaskStatus,
      reschedule,
      cancelLoanerBooking,
      markLoanerNoShow,
      undoNotes: (orderId: string) => {
        const entry = getUndoEligibleEntry()
        if (entry?.orderId === orderId) {
          runLatestEligibleUndoFromShortcut()
        }
      },
    }),
    [assignMechanic, cancelLoanerBooking, markLoanerNoShow, generatePdf, mechanics, navigate, reschedule, t, updateTaskStatus],
  )
}
