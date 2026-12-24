import { i18n } from '@/lib/i18n'
import { PublicBookingError } from '@/api/public-online-booking'
import { ONLINE_BOOKING_DAY_FULL, ONLINE_BOOKING_SLOT_TAKEN } from './booking-codes'
import type { BookingField, ValidatedField } from './booking-validation'

/** Translated inline error per field. */
export type BookingFieldErrors = Partial<Record<BookingField, string>>

/** Request property of the API → field of the form. */
const FIELD_BY_PROPERTY: Record<string, BookingField> = {
  appointmentTypeId: 'type',
  customerName: 'name',
  email: 'email',
  plate: 'plate',
  phone: 'phone',
  vehicleLabel: 'vehicleLabel',
  message: 'message',
}

/** Text of the client-side checks. */
export function validationErrors(fields: ValidatedField[]): BookingFieldErrors {
  return Object.fromEntries(fields.map((field) => [field, i18n.t(`workshop:publicBooking.validation.${field}`)]))
}

/**
 * Splits a failed submit into errors at the fields and, only when the answer names no field the form has, the general
 * message.
 */
export function submitFailure(error: unknown): { fields: BookingFieldErrors; general: string | null } {
  const issues = error instanceof PublicBookingError ? error.fieldIssues : []
  const fields: BookingFieldErrors = {}
  for (const issue of issues) {
    const field = FIELD_BY_PROPERTY[issue.field]
    if (!field) continue
    fields[field] =
      i18n.t(`errors:issues.${issue.code}`, { defaultValue: '' }) || i18n.t('workshop:publicBooking.validation.invalid')
  }
  return { fields, general: Object.keys(fields).length > 0 ? null : bookingErrorMessage(error) }
}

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
