import * as React from 'react'
import type { PlannerBooking } from '@/api/workshop'
import {
  movesCustomerAppointment,
  rescheduleNoticeTarget,
  toldTimeChanged,
  type PlannerMove,
  type RescheduleNoticeTarget,
} from '@/components/workshop/planner/planner-reschedule-notice'
import type { SeenSlot } from '@/features/workshop/planner/planner-schedule-changed'

type PerformReschedule = (
  orderId: string,
  bayId: string,
  startIso: string,
  durationMs: number,
  onMoved?: (move: PlannerMove, saved?: Parameters<typeof toldTimeChanged>[1]) => boolean | void,
  seen?: SeenSlot,
) => Promise<boolean>

/**
 * A drag that moves a customer appointment to another date or time opens the "Kunde informieren" dialog once the
 * server accepted the move. A bay change on the same start opens nothing (AUT-2078). The dialog covers toasts, so
 * the "moved" toast with "Rückgängig" appears when it closes (AUT-4120).
 */
export function usePlannerRescheduleNotice(bookings: PlannerBooking[], performReschedule: PerformReschedule) {
  const [target, setTarget] = React.useState<RescheduleNoticeTarget | null>(null)
  const close = React.useCallback(() => {
    target?.move?.announce()
    setTarget(null)
  }, [target])

  const performRescheduleWithNotice = React.useCallback(
    (orderId: string, bayId: string, startIso: string, durationMs: number, seen?: SeenSlot) => {
      const booking = bookings.find((entry) => entry.orderId === orderId)
      const offerNotice = booking !== undefined && movesCustomerAppointment(booking, startIso)
      return performReschedule(
        orderId,
        bayId,
        startIso,
        durationMs,
        offerNotice
          ? (move, saved) => {
              if (toldTimeChanged(booking, saved)) {
                setTarget({ ...rescheduleNoticeTarget(booking), move })
                return true
              }
              move.announce()
              return false
            }
          : undefined,
        seen,
      )
    },
    [bookings, performReschedule],
  )

  return { target, open: setTarget, close, performRescheduleWithNotice }
}
