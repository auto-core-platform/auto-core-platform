import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import {
  useAssignBoard,
  useGenerateWorkshopPdf,
  useUpdateWorkshopOrder,
  useWorkshopResources,
} from '@/api/workshop'
import { boardAbsentAssignedMessage } from '@/pages/workshop/workshop-board-presence'
import {
  runAssignWorkshopOrderMechanic,
  runRescheduleWorkshopOrder,
  type WorkshopOrderRescheduleRequest,
  type WorkshopOrderRowActionContext,
} from './work-order-row-actions'
import { useLoanerRunHandlers } from './use-loaner-run-handlers'
import { useChangeTaskStatus } from './use-change-task-status'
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
  const updateTaskStatus = useChangeTaskStatus()
  const workshopResourcesQuery = useWorkshopResources()
  const { cancelLoanerBooking, markLoanerNoShow, repairLoanerDamages } = useLoanerRunHandlers()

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
      repairLoanerDamages,
      undoNotes: (orderId: string) => {
        const entry = getUndoEligibleEntry()
        if (entry?.orderId === orderId) {
          runLatestEligibleUndoFromShortcut()
        }
      },
    }),
    [assignMechanic, cancelLoanerBooking, markLoanerNoShow, repairLoanerDamages, generatePdf, mechanics, navigate, reschedule, t, updateTaskStatus],
  )
}
