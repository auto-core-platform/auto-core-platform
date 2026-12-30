import * as React from 'react'
import { toast } from 'sonner'
import type { TFunction } from 'i18next'
import type { PlannerBooking, PlannerGridResponse } from '@/api/workshop'
import { storedWindow } from '@/components/workshop/planner/planner-extend'
import {
  bayFitMessage,
  bayFitToastId,
  findFreeFittingBay,
  fitsBayRequirement,
} from '@/features/workshop/planner/planner-bay-fit'
import type { PlannerBayLike } from '@/features/workshop/planner/planner-bay-label'
import type { SeenSlot } from '@/features/workshop/planner/planner-schedule-changed'

type Move = (
  orderId: string,
  bayId: string,
  startIso: string,
  durationMs: number,
  seen?: SeenSlot,
) => Promise<boolean>

type Range = { from: string; to: string }

type Context = {
  bookings: PlannerBooking[]
  bays: PlannerBayLike[]
  onlineRequests: PlannerGridResponse['onlineRequests']
  /** The range the bookings were loaded for; null while they are not. */
  loadedRange: Range | null
}

type Slot = { bayId: string; startIso: string; endIso: string }

/** A shown warning: the slot it is about, the one before the drop, and whether the planner has shown the former. */
type Warning = { slot: Slot; before: Slot; seen: boolean }

function sameSlot(a: Slot, b: Slot): boolean {
  return (
    a.bayId === b.bayId &&
    Date.parse(a.startIso) === Date.parse(b.startIso) &&
    Date.parse(a.endIso) === Date.parse(b.endIso)
  )
}

function slotOf(booking: PlannerBooking): Slot {
  return { bayId: booking.bayId, ...storedWindow(booking) }
}

/** As the planner query selects bookings: any overlap with the range. */
function inRange(slot: Slot, range: Range): boolean {
  return Date.parse(slot.startIso) < Date.parse(range.to) && Date.parse(slot.endIso) > Date.parse(range.from)
}

/**
 * Removes warnings the planner no longer backs: the order was moved on by any other way (undo, "Termin
 * verschieben", someone else) or is gone from the loaded days it was warned on. Until the reload shows the dropped slot, the slot from before the drop is expected.
 */
function useStaleWarningDismiss(bookings: PlannerBooking[], loadedRange: Range | null) {
  const warnings = React.useRef(new Map<string, Warning>())

  const dismiss = React.useCallback((orderId: string) => {
    if (warnings.current.delete(orderId)) toast.dismiss(bayFitToastId(orderId))
  }, [])

  React.useEffect(() => {
    for (const [orderId, warning] of warnings.current) {
      const booking = bookings.find((row) => row.orderId === orderId)
      if (!booking) {
        // Moved to another day or cancelled. Another or a loading range says nothing about the order.
        if (loadedRange && inRange(warning.slot, loadedRange)) dismiss(orderId)
        continue
      }
      const current = slotOf(booking)
      if (sameSlot(current, warning.slot)) warnings.current.set(orderId, { ...warning, seen: true })
      else if (warning.seen || !sameSlot(current, warning.before)) dismiss(orderId)
    }
  }, [bookings, loadedRange, dismiss])

  // The toast never times out: it must not outlive the planner that knows whether it still applies.
  React.useEffect(() => {
    const shown = warnings.current
    return () => {
      for (const orderId of shown.keys()) toast.dismiss(bayFitToastId(orderId))
      shown.clear()
    }
  }, [])

  const track = React.useCallback((orderId: string, slot: Slot, before: Slot) => {
    warnings.current.set(orderId, { slot, before, seen: false })
  }, [])

  return { track, dismiss }
}

/**
 * AUT-4141: after a drag onto a bay that cannot do the order's appointment type, the move stays saved and a warning
 * offers one click to a free bay that can.
 */
export function usePlannerBayFitMove(context: Context, t: TFunction<'workshop'>, performReschedule: Move): Move {
  // The toast action is clicked later: it must see the planner as it is then, not as it was at the drop.
  const latest = React.useRef<{ context: Context; move: Move }>({ context, move: performReschedule })

  const { track, dismiss } = useStaleWarningDismiss(context.bookings, context.loadedRange)

  const move = React.useCallback<Move>(
    async (orderId, bayId, startIso, durationMs, seen) => {
      const booking = latest.current.context.bookings.find((row) => row.orderId === orderId)
      const before = booking && slotOf(booking)
      const moved = await performReschedule(orderId, bayId, startIso, durationMs, seen)
      if (!moved) return moved
      const { bookings, bays, onlineRequests } = latest.current.context
      const requirement = booking?.bayRequirement
      if (!requirement || !before || fitsBayRequirement(requirement, bayId, bays)) {
        dismiss(orderId)
        return moved
      }
      const startAt = new Date(startIso).toISOString()
      const endAt = new Date(Date.parse(startIso) + durationMs).toISOString()
      const free = findFreeFittingBay({ requirement, bays, bookings, onlineRequests, startAt, endAt, ignoreOrderId: orderId })
      track(orderId, { bayId, startIso: startAt, endIso: endAt }, before)
      toast.warning(bayFitMessage(requirement, t), {
        id: bayFitToastId(orderId),
        description: booking.orderNumber,
        duration: Infinity,
        closeButton: true,
        // The long action label takes its own line, so the warning does not break mid-word.
        classNames: { toast: '!flex-wrap', content: '!basis-4/5', actionButton: '!ml-6' },
        action: free && {
          label: t('planner.bayFit.switch'),
          onClick: () =>
            void latest.current.move(orderId, free.id, startAt, durationMs, { bayId, startIso: startAt, endIso: endAt }),
        },
      })
      return moved
    },
    [performReschedule, t, track, dismiss],
  )

  React.useEffect(() => {
    latest.current = { context, move }
  }, [context, move])

  return move
}
