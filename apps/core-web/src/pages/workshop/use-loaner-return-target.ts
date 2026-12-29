import { useLoanerReturnBooking } from '@/api/loaner-return-booking'
import type { LoanerReturnTarget } from './loaner-return-summary'

/**
 * The booking the return dialog works on. A caller that only has the id (work order) gets the full booking first,
 * so hand-over values, driven km and known damages show there too. Null while loading; the bare id on a failed load.
 */
export function useLoanerReturnTarget(booking: LoanerReturnTarget | null): LoanerReturnTarget | null {
  // A list row (period end) or a caller with the hand-over values needs no second read.
  const idOnly = booking && booking.odometerOut === undefined && !booking.plannedTo
  const missingId = idOnly ? booking.id : ''
  const { data, isFetched } = useLoanerReturnBooking(missingId)
  if (!missingId) return booking
  // `isFetched` stays true when a failed read runs again; `isError` would not, and the open dialog would close.
  return data ?? (isFetched ? booking : null)
}
