export type ContactValues = {
  name: string
  email: string
  plate: string
  phone: string
  vehicleLabel: string
  message: string
}

export const EMPTY_CONTACT: ContactValues = {
  name: '',
  email: '',
  plate: '',
  phone: '',
  vehicleLabel: '',
  message: '',
}

/** The fields checked in the browser. */
export type ValidatedField = 'type' | 'slot' | 'name' | 'email' | 'plate' | 'phone' | 'code'

/** Every input that can carry an inline error; the last two only ever come from the API. */
export type BookingField = ValidatedField | 'vehicleLabel' | 'message'

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Mirrors the API rule (`common/decorators/phone-number.decorator.ts`): blank, or at least 6 digits and separators. */
const PHONE_SHAPE = /^(?:\+?(?=(?:\D*\d){6})[\d\s/()-]+)?$/

/** Every missing or malformed field of the booking form, in form order; empty when it can be submitted. */
export function formIssues(typeId: string | null, slotStart: string | null, contact: ContactValues): ValidatedField[] {
  const checks: [ValidatedField, boolean][] = [
    ['type', !typeId],
    ['slot', !slotStart],
    ['name', !contact.name.trim()],
    ['email', !EMAIL_SHAPE.test(contact.email.trim())],
    ['plate', !contact.plate.trim()],
    ['phone', !PHONE_SHAPE.test(contact.phone.trim())],
  ]
  return checks.filter(([, failed]) => failed).map(([field]) => field)
}

export function isValidCode(code: string): boolean {
  return /^\d{6}$/.test(code)
}
