import * as React from 'react'
import { toast } from 'sonner'
import type { PlannerMove } from '@/components/workshop/planner/planner-reschedule-notice'
import type { TFunction } from 'i18next'
import { useUpdateWorkshopOrder, type PlannerBooking } from '@/api/workshop'
import { getPermissionAwareErrorMessage } from '@/lib/error-utils'
import { bayOccupiedMessage } from '@/features/workshop/planner/planner-bay-occupied'
import { storedWindow } from '@/components/workshop/planner/planner-extend'
import {
  expectedSlotPayload,
  scheduleChangedMessage,
  seenSlot,
  type SeenSlot,
} from '@/features/workshop/planner/planner-schedule-changed'
import { formatDateLabel, formatLocalDateInZone, formatTimeInZone } from '@/lib/format'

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

function slotLabel(slot: Slot, context: RescheduleContext): string {
  const start = new Date(slot.startIso)
  const date = formatDateLabel(formatLocalDateInZone(start, context.plannerTimezone), context.plannerTimezone)
  const startTime = formatTimeInZone(slot.startIso, context.plannerTimezone)
  const endTime = formatTimeInZone(slot.endIso, context.plannerTimezone)
  const endDay = formatLocalDateInZone(new Date(slot.endIso), context.plannerTimezone)
  // An end on a later day (AUT-2410) names that day, so the toast does not read like an unchanged booking.
  const range =
    endDay === formatLocalDateInZone(start, context.plannerTimezone)
      ? `${startTime}–${endTime}`
      : `${startTime} – ${formatDateLabel(endDay, context.plannerTimezone)} ${endTime}`
  const bay = context.bays?.find((row) => row.id === slot.bayId)?.name
  return bay ? `${bay}, ${date} ${range}` : `${date} ${range}`
}

export function usePlannerPendingReschedule(t: TFunction<'workshop'>, context: RescheduleContext) {
  const updateOrder = useUpdateWorkshopOrder()
  const [pendingMoves, setPendingMoves] = React.useState<ReadonlySet<string>>(new Set())

  const patchSlot = React.useCallback(
    (orderId: string, slot: Slot, seen: SeenSlot | undefined) =>
      // mutateAsync, not mutate's callbacks: those only fire for the latest call of a hook instance.
      updateOrder.mutateAsync({
        id: orderId,
        bayId: slot.bayId,
        scheduledStartAt: slot.startIso,
        scheduledEndAt: slot.endIso,
        ...expectedSlotPayload(seen),
      }),
    [updateOrder],
  )

  const undoReschedule = React.useCallback(
    (orderId: string, previous: Slot, moved: Slot): Promise<string | null> => {
      setPendingMoves((current) => new Set(current).add(orderId))
      return patchSlot(orderId, previous, moved)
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
      onMoved?: (move: PlannerMove) => void,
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
        .then(() => {
          const target = slotLabel(next, context)
          const message = orderNumber
            ? t('planner.page.rescheduled', { orderNumber, target })
            : t('planner.page.rescheduledNoNumber', { target })
          if (!previous) {
            toast.success(message)
          } else {
            const move = plannerMove({
              message,
              undoLabel: t('planner.page.undo'),
              previousLabel: slotLabel(previous, context),
              nextLabel: target,
              revert: () => undoReschedule(orderId, previous, next),
            })
            if (onMoved) onMoved(move)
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
