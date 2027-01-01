import type { BookingRequestItem } from '@/api/online-booking'
import { formatCustomerName, type CustomerNameParts } from '@/lib/format-customer-name'

/** Contact data of a customer or vehicle that an online request can be matched with. */
export type BookingRequestMatcher = {
  email?: string | null
  phone?: string | null
  /** AUT-4905: every number of the customer. */
  phones?: string[]
  plate?: string | null
}

const plateKey = (value: string) => value.replace(/[\s-]+/g, '').toUpperCase()
const digitsKey = (value: string) => value.replace(/\D/g, '')
const textKey = (value: string) => value.trim().toLowerCase()

/** A request belongs to the record when email, phone digits or plate agree. */
export function matchesBookingRequest(request: BookingRequestItem, matcher: BookingRequestMatcher): boolean {
  if (matcher.email && textKey(request.email) === textKey(matcher.email)) return true
  if (matcher.plate && plateKey(request.plate) === plateKey(matcher.plate)) return true
  const requested = digitsKey(request.phone ?? '')
  if (requested.length < 6) return false
  return [matcher.phone, ...(matcher.phones ?? [])].some((phone) => digitsKey(phone ?? '') === requested)
}

export type BookingRequestPerson = CustomerNameParts & { email?: string | null; phone?: string | null }

/** AUT-3638: was the request made by this customer? Email, phone digits or name agree. */
export function isRequestFromCustomer(request: BookingRequestItem, customer: BookingRequestPerson | null): boolean {
  if (!customer) return false
  if (matchesBookingRequest(request, { email: customer.email, phone: customer.phone })) return true
  return textKey(request.customerName) === textKey(formatCustomerName(customer))
}

const PHONE_WORD = /^[+\d()/.-]{3,}$/

function wordMatches(item: BookingRequestItem, word: string, haystack: string): boolean {
  if (haystack.includes(word) || haystack.includes(plateKey(word).toLowerCase())) return true
  return PHONE_WORD.test(word) && digitsKey(item.phone ?? '').includes(digitsKey(word))
}

/** Page filter: every word of the query must occur in name, email, phone, plate or vehicle label. */
export function filterBookingRequests(items: BookingRequestItem[], query: string): BookingRequestItem[] {
  const words = textKey(query).split(/\s+/).filter(Boolean)
  if (words.length === 0) return items
  return items.filter((item) => {
    const haystack = [item.customerName, item.email, item.phone, item.plate, plateKey(item.plate), item.vehicleLabel]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
    return words.every((word) => wordMatches(item, word, haystack))
  })
}
