import { matchesSearchFields } from '@/lib/search-normalize'

export type DueSearchFields = {
  plate: string
  make: string
  model: string
  vin: string
  saleNumber: string
  customer: string
  phone: string
  dateLabels: string[]
}

/** Digits only; a leading `+43`/`0043` becomes the national `0`, like the API's `phone_digits`. */
export function phoneDigits(value: string): string {
  const digits = value.replace(/\D/g, '')
  const international = /^\s*(\+|00)/.test(value)
  if (international && digits.startsWith('0043')) return `0${digits.slice(4)}`
  if (international && digits.startsWith('43') && digits.length > 2) return `0${digits.slice(2)}`
  return digits
}

/**
 * A due-list row matches by the shared list search (whole query as plate/VIN/number or every word in any field),
 * or when the query is a phone number written with another prefix or spacing.
 */
export function matchesDueSearch(fields: DueSearchFields, search: string): boolean {
  const term = search.trim()
  if (!term) return true
  const phone = phoneDigits(fields.phone)
  const searchable = [
    fields.plate,
    fields.make,
    fields.model,
    `${fields.make} ${fields.model}`,
    fields.vin,
    fields.saleNumber,
    fields.customer,
    fields.phone,
    phone,
    ...fields.dateLabels,
  ]
  if (matchesSearchFields(searchable, term)) return true
  const digits = phoneDigits(term)
  return digits.length >= 3 && /^[\d\s+()/.-]+$/.test(term) && phone.includes(digits)
}
