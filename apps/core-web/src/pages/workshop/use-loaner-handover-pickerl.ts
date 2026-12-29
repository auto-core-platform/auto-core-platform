import { useTranslation } from 'react-i18next'

import { useLoanerBooking } from '@/api/loaner-vehicles'
import { loanerDay, pickerlState } from './loaner-due-dates'

/** Sticker of the booked car on the hand-over day (now, unless a time was entered). */
export function useLoanerHandOverPickerl(bookingId: string, handedOverAt: string | undefined) {
  const { t } = useTranslation('workshop')
  const pickerl = useLoanerBooking(bookingId).data?.loanerVehicle?.pickerl
  const state = pickerlState(pickerl, loanerDay(handedOverAt ?? new Date()))
  return { pickerl, state, blockedReason: state === 'blocked' ? t('loaner.pickerl.blockedReason') : null }
}
