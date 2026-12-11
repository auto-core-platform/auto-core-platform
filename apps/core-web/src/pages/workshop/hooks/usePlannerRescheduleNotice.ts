import * as React from 'react'
import type { PlannerBooking } from '@/api/workshop'
import {
  movesCustomerAppointment,
  rescheduleNoticeTarget,
  type RescheduleNoticeTarget,
} from '@/components/workshop/planner/planner-reschedule-notice'

type PerformReschedule = (
  orderId: string,
  bayId: string,
  startIso: string,
  durationMs: number,
  onMoved?: () => void,
) => Promise<boolean>

/**
 * A drag that moves a customer appointment to another date or time opens the "Kunde informieren" dialog once the
 * server accepted the move. A bay change on the same start opens nothing (AUT-2078).
 */
export function usePlannerRescheduleNotice(bookings: PlannerBooking[], performReschedule: PerformReschedule) {
  const [target, setTarget] = React.useState<RescheduleNoticeTarget | null>(null)
  const close = React.useCallback(() => setTarget(null), [])

  const performRescheduleWithNotice = React.useCallback(
    (orderId: string, bayId: string, startIso: string, durationMs: number) => {
      const booking = bookings.find((entry) => entry.orderId === orderId)
      const offerNotice = booking !== undefined && movesCustomerAppointment(booking, startIso)
      return performReschedule(
        orderId,
        bayId,
        startIso,
        durationMs,
        offerNotice ? () => setTarget(rescheduleNoticeTarget(booking)) : undefined,
      )
    },
    [bookings, performReschedule],
  )

  return { target, open: setTarget, close, performRescheduleWithNotice }
}
