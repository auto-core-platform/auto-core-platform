import type { LoanerBooking } from '@/api/loaner-vehicles'
import { useLoanerActualTime } from './use-loaner-actual-time'

/** The two time fields of a return correction, filled with the stored times. */
export function useLoanerCorrectionTimes(booking: LoanerBooking) {
  const handedOver = useLoanerActualTime({ initial: booking.handedOverAt ?? booking.plannedFrom, withReason: false })
  const returned = useLoanerActualTime({
    initial: booking.returnedAt,
    notBefore: handedOver.iso ?? booking.handedOverAt,
    withReason: false,
  })
  return { handedOver, returned }
}
