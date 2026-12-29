import type { AcceptBookingRequestPayload, BookingRequestItem } from '@/api/online-booking'

/** AUT-3807: the values a new customer and vehicle are stored with, as the advisor sees and corrects them. */
export type NewRecordValues = { firstName: string; lastName: string; companyName: string; phone: string; email: string; plate: string }
export type NewRecordEdits = Partial<NewRecordValues>

type Requested = Pick<BookingRequestItem, 'customerName' | 'phone' | 'email' | 'plate'>

/** What the server stores without a correction: the same name split, lower-case email and canonical plate. */
export function requestedValues(request: Requested): NewRecordValues {
  const parts = request.customerName.trim().split(/\s+/).filter(Boolean)
  const lastName = parts.pop() ?? ''
  return {
    firstName: parts.join(' '),
    lastName,
    companyName: request.customerName.trim(),
    phone: request.phone ?? '',
    email: request.email.trim().toLowerCase(),
    plate: request.plate.replace(/\s+/g, ' ').trim().toUpperCase(),
  }
}

export type NewRecordIssue = 'nameMissing' | 'companyMissing' | 'emailInvalid' | 'phoneInvalid' | 'plateInvalid'

// Same shapes as the server's DTO rules; only changed values are checked, so an accept without edits is never blocked here.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const PHONE = /^(?:\+?(?=(?:\D*\d){6})[\d\s/()-]+)?$/
const PLATE_CHARACTER = /[\p{L}\p{N}]/u

export function customerIssue(values: NewRecordValues, edits: NewRecordEdits, company: boolean): NewRecordIssue | null {
  if (company && !values.companyName.trim()) return 'companyMissing'
  if (!company && !values.firstName.trim() && !values.lastName.trim()) return 'nameMissing'
  if (edits.email?.trim() && !EMAIL.test(edits.email.trim())) return 'emailInvalid'
  if (edits.phone !== undefined && !PHONE.test(edits.phone.trim())) return 'phoneInvalid'
  return null
}

export function vehicleIssue(edits: NewRecordEdits): NewRecordIssue | null {
  return edits.plate !== undefined && !PLATE_CHARACTER.test(edits.plate) ? 'plateInvalid' : null
}

const CUSTOMER_FIELDS = ['firstName', 'lastName', 'companyName', 'phone', 'email'] as const

/** Only changed values are sent; without a change the payload stays as before. */
export function newRecordPayload(
  requested: NewRecordValues,
  edits: NewRecordEdits,
  create: { customer: boolean; company: boolean; vehicle: boolean },
): Pick<AcceptBookingRequestPayload, 'newCustomer' | 'newVehicle'> {
  const skipped: readonly string[] = create.company ? ['firstName', 'lastName'] : ['companyName']
  const changed = CUSTOMER_FIELDS.filter(
    (field) => !skipped.includes(field) && edits[field] !== undefined && edits[field]?.trim() !== requested[field],
  )
  const plate = edits.plate?.trim()
  return {
    ...(create.customer && changed.length > 0
      ? { newCustomer: Object.fromEntries(changed.map((field) => [field, edits[field]?.trim()])) }
      : {}),
    ...(create.vehicle && plate !== undefined && plate !== requested.plate ? { newVehicle: { plate } } : {}),
  }
}
