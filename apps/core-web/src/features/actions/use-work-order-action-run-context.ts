import { useEstimateApprovalContext } from '@/pages/workshop/hooks/useEstimateApprovalGate'
import { useCallback, useMemo } from 'react'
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
import {
  runAssignWorkshopOrderMechanic,
  runRescheduleWorkshopOrder,
  runUpdateWorkshopOrderTaskStatus,
  type WorkshopOrderRescheduleRequest,
  type WorkshopOrderRowActionContext,
} from './work-order-row-actions'
import { useCancelLoanerBooking } from '@/api/loaner-vehicles'
import { runCancelLoanerBooking } from './loaner-actions'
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
  const cancelLoaner = useCancelLoanerBooking()

  const mechanics = useMemo(
    () =>
      workshopResourcesQuery?.data?.mechanics
        ?.filter((mechanic) => mechanic.isActive)
        .map((mechanic) => ({ id: mechanic.id, name: mechanic.name })) ?? [],
    [workshopResourcesQuery?.data],
  )

  const assignMechanic = useCallback(
    async (orderId: string, mechanicId: string | null, currentMechanicId: string | null) => {
      await runAssignWorkshopOrderMechanic(orderId, mechanicId, currentMechanicId, assignBoard.mutateAsync, t)
    },
    [assignBoard, t],
  )

  const estimateGate = useEstimateApprovalContext()

  const updateTaskStatus = useCallback(
    async (
      orderId: string,
      taskId: string,
      status: WorkshopTaskStatus,
      previousStatus?: WorkshopTaskStatus,
      reason?: string,
    ): Promise<void> => {
      const run = async (reasonText?: string): Promise<void> => {
        await runUpdateWorkshopOrderTaskStatus(
          orderId,
          taskId,
          status,
          updateTask.mutateAsync,
          t,
          previousStatus,
          estimateGate && {
            reason: reasonText,
            // The server refused: the shared warning offers the options (AUT-2023).
            onNotApproved: (estimateNumber) =>
              void estimateGate.request({
                orderId,
                estimateNumber,
                resume: (text) => run(text ?? ''),
              }),
          },
        )
      }
      await run(reason)
    },
    [t, updateTask, estimateGate],
  )

  const reschedule = useCallback(
    async (request: WorkshopOrderRescheduleRequest) => {
      await runRescheduleWorkshopOrder(request, updateOrder.mutateAsync, t)
    },
    [t, updateOrder],
  )

  const cancelLoanerBooking = useCallback(
    async (bookingId: string) => {
      await runCancelLoanerBooking(bookingId, cancelLoaner.mutateAsync, t)
    },
    [cancelLoaner, t],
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
      undoNotes: (orderId: string) => {
        const entry = getUndoEligibleEntry()
        if (entry?.orderId === orderId) {
          runLatestEligibleUndoFromShortcut()
        }
      },
    }),
    [assignMechanic, cancelLoanerBooking, generatePdf, mechanics, navigate, reschedule, t, updateTaskStatus],
  )
}
