import { useTranslation } from 'react-i18next'

import { useLoanerBooking } from '@/api/loaner-vehicles'
import { loanerDay, pickerlState } from './loaner-due-dates'

/**
 * Sticker of the booked car on the hand-over day (now, unless a time was entered), and what holds the save back:
 * an expired tolerance period, else a damage photo still in processing.
 * The booking is fetched again on every opening: someone may have recorded a new sticker since.
 */
export function useLoanerHandOverPickerl(bookingId: string, handedOverAt: string | undefined, photoPending: boolean) {
  const { t } = useTranslation('workshop')
  const pickerl = useLoanerBooking(bookingId, { refetchOnMount: 'always' }).data?.loanerVehicle?.pickerl
  const state = pickerlState(pickerl, loanerDay(handedOverAt ?? new Date()))
  const photoReason = photoPending ? t('loaner.damage.photoPending') : null
  return { pickerl, state, blockedReason: state === 'blocked' ? t('loaner.pickerl.blockedReason') : photoReason }
}
