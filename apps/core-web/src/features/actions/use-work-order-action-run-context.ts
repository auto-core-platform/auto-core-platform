import { estimateApprovalGate } from '@/features/workshop/estimate-approval-gate'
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
import { boardAbsentAssignedMessage } from '@/pages/workshop/workshop-board-presence'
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
        .map((mechanic) => ({
          id: mechanic.id,
          name: mechanic.name,
          absentHint: boardAbsentAssignedMessage(t, mechanic.name, mechanic),
        })) ?? [],
    [workshopResourcesQuery?.data, t],
  )

  const assignMechanic = useCallback(
    async (orderId: string, mechanicId: string | null, currentMechanicId: string | null) => {
      const target = mechanics.find((mechanic) => mechanic.id === mechanicId)
      await runAssignWorkshopOrderMechanic(orderId, mechanicId, currentMechanicId, assignBoard.mutateAsync, t, {
        to: target?.name ?? null,
        absentHint: target?.absentHint ?? null,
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
            // The server refused: the shared warning offers the options (AUT-2023).
            onNotApproved: (estimateNumber) =>
              void estimateApprovalGate.request({
                orderId,
                estimateNumber,
                resume: (text) => run(text ?? ''),
              }),
          },
        )
      }
      await run()
    },
    [t, updateTask],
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
