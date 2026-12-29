import * as React from 'react'
import { toast } from 'sonner'
import type { TFunction } from 'i18next'
import type { PlannerBooking, PlannerGridResponse } from '@/api/workshop'
import { bayFitMessage, findFreeFittingBay, fitsBayRequirement } from '@/features/workshop/planner/planner-bay-fit'
import type { PlannerBayLike } from '@/features/workshop/planner/planner-bay-label'
import type { SeenSlot } from '@/features/workshop/planner/planner-schedule-changed'

type Move = (
  orderId: string,
  bayId: string,
  startIso: string,
  durationMs: number,
  seen?: SeenSlot,
) => Promise<boolean>

type Context = {
  bookings: PlannerBooking[]
  bays: PlannerBayLike[]
  onlineRequests: PlannerGridResponse['onlineRequests']
}

/**
 * AUT-4141: after a drag onto a bay that cannot do the order's appointment type, the move stays saved and a warning
 * offers one click to a free bay that can.
 */
export function usePlannerBayFitMove(context: Context, t: TFunction<'workshop'>, performReschedule: Move): Move {
  // The toast action is clicked later: it must see the planner as it is then, not as it was at the drop.
  const latest = React.useRef<{ context: Context; move: Move }>({ context, move: performReschedule })

  const warned = React.useRef(new Set<string>())

  const move = React.useCallback<Move>(
    async (orderId, bayId, startIso, durationMs, seen) => {
      const moved = await performReschedule(orderId, bayId, startIso, durationMs, seen)
      if (!moved) return moved
      const { bookings, bays, onlineRequests } = latest.current.context
      const booking = bookings.find((row) => row.orderId === orderId)
      const requirement = booking?.bayRequirement
      const id = `planner-bay-fit-${orderId}`
      if (!requirement || fitsBayRequirement(requirement, bayId, bays)) {
        if (warned.current.delete(id)) toast.dismiss(id)
        return moved
      }
      const startAt = new Date(startIso).toISOString()
      const endAt = new Date(Date.parse(startIso) + durationMs).toISOString()
      const free = findFreeFittingBay({ requirement, bays, bookings, onlineRequests, startAt, endAt, ignoreOrderId: orderId })
      warned.current.add(id)
      toast.warning(bayFitMessage(requirement, t), {
        id,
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
    [performReschedule, t],
  )

  React.useEffect(() => {
    latest.current = { context, move }
  }, [context, move])

  return move
}
