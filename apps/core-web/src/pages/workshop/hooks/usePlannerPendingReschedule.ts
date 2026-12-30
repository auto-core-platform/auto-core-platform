import * as React from 'react'
import { toast } from 'sonner'
import {
  createPlannerMove,
  type PlannerMove,
  type SavedTimes,
} from '@/components/workshop/planner/planner-reschedule-notice'
import { pickupUndoPayload, type PickupChange } from '@/components/workshop/planner/planner-pickup-offer'
import type { TFunction } from 'i18next'
import { useUpdateWorkshopOrder, type PlannerBooking } from '@/api/workshop'
import { getPermissionAwareErrorMessage } from '@/lib/error-utils'
import { formatDateTime } from '@/lib/format/display'
import { bayFitToastId } from '@/features/workshop/planner/planner-bay-fit'
import { bayOccupiedMessage } from '@/features/workshop/planner/planner-bay-occupied'
import { missedPickup, storedWindow } from '@/components/workshop/planner/planner-extend'
import {
  expectedSlotPayload,
  scheduleChangedMessage,
  seenSlot,
  slotLabel,
  type SeenSlot,
} from '@/features/workshop/planner/planner-schedule-changed'

type RescheduleContext = {
  bookings: PlannerBooking[]
  bays?: Array<{ id: string; name: string }>
  plannerTimezone: string
}

type Slot = { bayId: string; startIso: string; endIso: string }

/** AUT-4622: "Rückgängig" puts the bring time back as it was, without the rule or a question. */
function bringBeforeMove(booking: PlannerBooking) {
  return {
    restoreBringAt: booking.bringAt ?? null,
    restoreBringManual: Boolean(booking.bringAt && booking.bringAtManual),
    customerWaits: booking.customerWaits ?? false,
    keyDrop: booking.keyDrop ?? false,
  }
}

export function usePlannerPendingReschedule(t: TFunction<'workshop'>, context: RescheduleContext) {
  const updateOrder = useUpdateWorkshopOrder()
  const [pendingMoves, setPendingMoves] = React.useState<ReadonlySet<string>>(new Set())

  const patchSlot = React.useCallback(
    (
      orderId: string,
      slot: Slot,
      seen: SeenSlot | undefined,
      /** Undo only: the bring time and, when it was moved along, the pickup promise as they were. */
      restore?: ReturnType<typeof bringBeforeMove> & ReturnType<typeof pickupUndoPayload>,
    ) =>
      // mutateAsync, not mutate's callbacks: those only fire for the latest call of a hook instance.
      updateOrder.mutateAsync({
        id: orderId,
        bayId: slot.bayId,
        scheduledStartAt: slot.startIso,
        scheduledEndAt: slot.endIso,
        ...expectedSlotPayload(seen),
        ...restore,
      }),
    [updateOrder],
  )

  const undoReschedule = React.useCallback(
    (
      orderId: string,
      previous: Slot,
      moved: Slot,
      bring: ReturnType<typeof bringBeforeMove>,
      pickup?: PickupChange,
    ): Promise<string | null> => {
      setPendingMoves((current) => new Set(current).add(orderId))
      return patchSlot(orderId, previous, moved, { ...bring, ...pickupUndoPayload(pickup) })
        .then(() => {
          // AUT-4141: the warning was about the slot that is now taken back.
          toast.dismiss(bayFitToastId(orderId))
          toast.success(t('planner.page.rescheduleUndone'))
          return null
        })
        .catch(
          (error: unknown) =>
            scheduleChangedMessage(error, t, (slot) => slotLabel(slot, context)) ??
            bayOccupiedMessage(error, t, context.plannerTimezone) ??
            getPermissionAwareErrorMessage(error, t('planner.page.rescheduleFailed')),
        )
        .finally(() => {
          setPendingMoves((current) => {
            const remaining = new Set(current)
            remaining.delete(orderId)
            return remaining
          })
        })
    },
    [patchSlot, t, context],
  )

  const performReschedule = React.useCallback(
    (
      orderId: string,
      bayId: string,
      startIso: string,
      durationMs: number,
      /**
       * Takes over the "moved" toast: the caller shows it via `move.announce()` once it is reachable. Returns true
       * when it opened "Kunde informieren", which names a missed pickup itself (AUT-4146).
       */
      onMoved?: (move: PlannerMove, saved?: SavedTimes) => boolean | void,
      /** What the user saw when they started the change, if a dialog came in between (AUT-4121). */
      seen?: SeenSlot,
    ): Promise<boolean> => {
      if (pendingMoves.has(orderId)) return Promise.resolve(false)
      const start = new Date(startIso)
      const next: Slot = {
        bayId,
        startIso: start.toISOString(),
        endIso: new Date(start.getTime() + durationMs).toISOString(),
      }
      const before = context.bookings.find((row) => row.orderId === orderId)
      const previous: Slot | null = before
        ? { bayId: before.bayId, ...storedWindow(before) }
        : null
      const orderNumber = before?.orderNumber
      setPendingMoves((current) => new Set(current).add(orderId))

      return patchSlot(orderId, next, seen ?? (before && seenSlot(before)))
        .then((saved) => {
          const target = slotLabel(next, context)
          const message = orderNumber
            ? t('planner.page.rescheduled', { orderNumber, target })
            : t('planner.page.rescheduledNoNumber', { target })
          let noticeOpened = false
          if (!before || !previous) {
            toast.success(message)
          } else {
            const move = createPlannerMove({
              message,
              undoLabel: t('planner.page.undo'),
              previousLabel: slotLabel(previous, context),
              nextLabel: target,
              revert: (pickup) => undoReschedule(orderId, previous, next, bringBeforeMove(before), pickup),
            })
            if (onMoved) noticeOpened = onMoved(move, saved) === true
            else move.announce()
          }
          const pickup = before && previous && missedPickup(before.pickupPromisedAt, previous, next)
          if (pickup && !noticeOpened) {
            toast.warning(
              t('planner.extend.afterPickup', { time: formatDateTime(pickup, { timeZone: context.plannerTimezone }) }),
            )
          }
          return true
        })
        .catch((error: unknown) => {
          toast.error(
            scheduleChangedMessage(error, t, (slot) => slotLabel(slot, context)) ??
              bayOccupiedMessage(error, t, context.plannerTimezone) ??
              getPermissionAwareErrorMessage(error, t('planner.page.rescheduleFailed')),
          )
          return false
        })
        .finally(() => {
          setPendingMoves((current) => {
            const remaining = new Set(current)
            remaining.delete(orderId)
            return remaining
          })
        })
    },
    [pendingMoves, t, context, patchSlot, undoReschedule],
  )

  return { pendingMoves, performReschedule }
}
