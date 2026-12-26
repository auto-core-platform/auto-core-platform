import * as React from 'react'
import { toast } from 'sonner'
import type { PlannerMove, SavedTimes } from '@/components/workshop/planner/planner-reschedule-notice'
import type { TFunction } from 'i18next'
import { useUpdateWorkshopOrder, type PlannerBooking } from '@/api/workshop'
import { getPermissionAwareErrorMessage } from '@/lib/error-utils'
import { bayOccupiedMessage } from '@/features/workshop/planner/planner-bay-occupied'
import { storedWindow } from '@/components/workshop/planner/planner-extend'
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

/** How long the "moved" toast offers "Rückgängig" (AUT-4120). */
export const PLANNER_MOVE_UNDO_MS = 10_000

/** Ties the toast and the dialog to one undo: once the move is taken back, neither offers it again. */
function plannerMove(input: {
  message: string
  undoLabel: string
  previousLabel: string
  nextLabel: string
  revert: () => Promise<string | null>
}): PlannerMove {
  let toastId: string | number | undefined
  let undone = false
  let announced = false
  const undo = async () => {
    const failure = await input.revert()
    if (failure === null) {
      undone = true
      if (toastId !== undefined) toast.dismiss(toastId)
    }
    return failure
  }
  const announce = () => {
    // Closing while a choice is still saving calls this twice; one toast is enough.
    if (undone || announced) return
    announced = true
    toastId = toast.success(input.message, {
      duration: PLANNER_MOVE_UNDO_MS,
      action: {
        label: input.undoLabel,
        onClick: () => void undo().then((failure) => failure && toast.error(failure)),
      },
    })
  }
  return { previousLabel: input.previousLabel, nextLabel: input.nextLabel, undo, announce }
}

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
    (orderId: string, slot: Slot, seen: SeenSlot | undefined, bring?: ReturnType<typeof bringBeforeMove>) =>
      // mutateAsync, not mutate's callbacks: those only fire for the latest call of a hook instance.
      updateOrder.mutateAsync({
        id: orderId,
        bayId: slot.bayId,
        scheduledStartAt: slot.startIso,
        scheduledEndAt: slot.endIso,
        ...expectedSlotPayload(seen),
        ...bring,
      }),
    [updateOrder],
  )

  const undoReschedule = React.useCallback(
    (orderId: string, previous: Slot, moved: Slot, bring: ReturnType<typeof bringBeforeMove>): Promise<string | null> => {
      setPendingMoves((current) => new Set(current).add(orderId))
      return patchSlot(orderId, previous, moved, bring)
        .then(() => {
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
      /** Takes over the "moved" toast: the caller shows it via `move.announce()` once it is reachable. */
      onMoved?: (move: PlannerMove, saved?: SavedTimes) => void,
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
          if (!before || !previous) {
            toast.success(message)
          } else {
            const move = plannerMove({
              message,
              undoLabel: t('planner.page.undo'),
              previousLabel: slotLabel(previous, context),
              nextLabel: target,
              revert: () => undoReschedule(orderId, previous, next, bringBeforeMove(before)),
            })
            if (onMoved) onMoved(move, saved)
            else move.announce()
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
