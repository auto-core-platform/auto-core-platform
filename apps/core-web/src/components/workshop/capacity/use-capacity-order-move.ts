import * as React from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import {
  useUpdateWorkshopOrder,
  workshopKeys,
  workshopOrderDetailQueryOptions,
  type WorkshopCapacityWeek,
} from '@/api/workshop'
import type { WorkshopOrder } from '@/api/types'
import {
  PlannerRescheduleNoticeContext,
  createPlannerMove,
  movesCustomerAppointment,
  toldTimeChanged,
  type SavedTimes,
} from '@/components/workshop/planner/planner-reschedule-notice'
import { pickupUndoPayload, type PickupChange } from '@/components/workshop/planner/planner-pickup-offer'
import { planMoveSchedule, startingAt, type CapacityMoveRequest } from '@/features/workshop/capacity/capacity-move'
import { moveErrorMessage } from '@/features/workshop/capacity/capacity-move-error'
import { noticeSubject, noticeTarget, undoMovePayload, type CapacitySlot } from '@/features/workshop/capacity/capacity-move-undo'
import { bayOccupiedMessage } from '@/features/workshop/planner/planner-bay-occupied'
import { scheduleChangedMessage, slotLabel } from '@/features/workshop/planner/planner-schedule-changed'
import { getPermissionAwareErrorMessage } from '@/lib/error-utils'

type MoveWeek = Pick<WorkshopCapacityWeek, 'timezone' | 'today' | 'bays'>

/**
 * The "moved" message with "Rückgängig"; a move of a customer appointment to another day or time first opens
 * "Kunde informieren", as in the planner (AUT-3844).
 */
function useAnnounceMove({ timezone, bays }: MoveWeek) {
  const { t } = useTranslation('workshop')
  const queryClient = useQueryClient()
  const updateOrder = useUpdateWorkshopOrder()
  const openNotice = React.useContext(PlannerRescheduleNoticeContext)

  return (order: WorkshopOrder, previous: CapacitySlot, moved: CapacitySlot, saved: SavedTimes) => {
    const context = { bays, plannerTimezone: timezone }
    const revert = async (pickup?: PickupChange) => {
      try {
        await updateOrder.mutateAsync({
          ...undoMovePayload(order, previous, moved, Date.now()),
          ...pickupUndoPayload(pickup),
        })
      } catch (error) {
        return (
          scheduleChangedMessage(error, t, (slot) => slotLabel(slot, context)) ??
          bayOccupiedMessage(error, t, timezone) ??
          getPermissionAwareErrorMessage(error, t('planner.page.rescheduleFailed'))
        )
      }
      await queryClient.invalidateQueries({ queryKey: [...workshopKeys.all, 'capacity'] })
      toast.success(t('planner.page.rescheduleUndone'))
      return null
    }
    const move = createPlannerMove({
      message: t('capacity.move.done'),
      undoLabel: t('planner.page.undo'),
      previousLabel: slotLabel(previous, context),
      nextLabel: slotLabel(moved, context),
      revert,
    })
    const subject = noticeSubject(order, previous)
    if (openNotice && movesCustomerAppointment(subject, moved.startIso) && toldTimeChanged(subject, saved)) {
      openNotice({ ...noticeTarget(order), move })
    } else {
      move.announce()
    }
  }
}

/** Moves an order to another bay and/or day; the API scopes the order to the active tenant and site. */
export function useCapacityOrderMove(week: MoveWeek) {
  const { timezone, today } = week
  const { t } = useTranslation('workshop')
  const queryClient = useQueryClient()
  const updateOrder = useUpdateWorkshopOrder()
  const announceMove = useAnnounceMove(week)
  const [movingId, setMovingId] = React.useState<string | null>(null)

  const move = async ({ orderId, bayId, targetDate, startIso: laterStartIso }: CapacityMoveRequest) => {
    setMovingId(orderId)
    try {
      const order = await queryClient.fetchQuery({ ...workshopOrderDetailQueryOptions(orderId), staleTime: 0 })
      const targetBayId = bayId ?? order.bayId
      if (!order.bayId || !targetBayId || !order.scheduledStartAt || !order.scheduledEndAt) {
        toast.error(t('capacity.move.failed'))
        return
      }
      const previous = { bayId: order.bayId, startIso: order.scheduledStartAt, endIso: order.scheduledEndAt }
      const next = {
        bayId: targetBayId,
        ...(laterStartIso
          ? startingAt(previous, laterStartIso)
          : planMoveSchedule(previous, { targetDate, timezone, today, nowMs: Date.now() })),
      }
      const saved = await updateOrder.mutateAsync({
        id: orderId,
        bayId: next.bayId,
        scheduledStartAt: next.startIso,
        scheduledEndAt: next.endIso,
      })
      await queryClient.invalidateQueries({ queryKey: [...workshopKeys.all, 'capacity'] })
      announceMove(order, previous, next, saved)
    } catch (error) {
      toast.error(moveErrorMessage(error, t, timezone))
    } finally {
      setMovingId(null)
    }
  }

  return { move, movingId }
}
