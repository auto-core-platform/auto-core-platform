import { i18n } from '@/lib/i18n'
import { PublicBookingError } from '@/api/public-online-booking'
import { ONLINE_BOOKING_DAY_FULL, ONLINE_BOOKING_SLOT_TAKEN } from './booking-codes'

/** Customer-facing text of a failed call: the registered error code first, then the HTTP status, then a generic line. */
export function bookingErrorMessage(error: unknown): string {
  const generic = i18n.t('workshop:publicBooking.errors.default')
  if (!(error instanceof PublicBookingError)) return generic
  const byCode = error.code ? i18n.t(`errors:codes.${error.code}`, { defaultValue: '' }) : ''
  return (
    byCode ||
    i18n.t(`workshop:publicBooking.errors.${error.status}`, {
      defaultValue: generic,
    })
  )
}

/** Why the chosen slot can no longer be booked: the customer picks another one, everything else stays. */
export type SlotConflict = 'taken' | 'dayFull'

export function slotConflict(error: unknown): SlotConflict | null {
  if (!(error instanceof PublicBookingError) || error.status !== 409) return null
  if (error.code === ONLINE_BOOKING_SLOT_TAKEN) return 'taken'
  return error.code === ONLINE_BOOKING_DAY_FULL ? 'dayFull' : null
}
