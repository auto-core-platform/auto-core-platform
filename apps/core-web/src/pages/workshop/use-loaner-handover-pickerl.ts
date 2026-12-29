import { useTranslation } from 'react-i18next'

import { useLoanerBooking } from '@/api/loaner-vehicles'
import { loanerDay, pickerlState } from './loaner-due-dates'

/**
 * Sticker of the booked car on the hand-over day (now, unless a time was entered), and what holds the save back:
 * an expired tolerance period, else `otherReason`.
 * The booking is fetched again on every opening: someone may have recorded a new sticker since.
 */
export function useLoanerHandOverPickerl(bookingId: string, handedOverAt: string | undefined, otherReason: string | null) {
  const { t } = useTranslation('workshop')
  const pickerl = useLoanerBooking(bookingId, { refetchOnMount: 'always' }).data?.loanerVehicle?.pickerl
  const state = pickerlState(pickerl, loanerDay(handedOverAt ?? new Date()))
  return { pickerl, state, blockedReason: state === 'blocked' ? t('loaner.pickerl.blockedReason') : otherReason }
}
