import { phoneDigits } from '@/lib/phone-digits'
import { matchesSearchFields } from '@/lib/search-normalize'

export { phoneDigits }

export type DueSearchFields = {
  plate: string
  make: string
  model: string
  vin: string
  saleNumber: string
  customer: string
  phone: string
  furtherPhones?: string[]
  dateLabels: string[]
}

/**
 * A due-list row matches by the shared list search (whole query as plate/VIN/number or every word in any field),
 * or when the query is one of the customer's phone numbers written with another prefix or spacing.
 */
export function matchesDueSearch(fields: DueSearchFields, search: string): boolean {
  const term = search.trim()
  if (!term) return true
  const phones = [fields.phone, ...(fields.furtherPhones ?? [])]
  const phoneKeys = phones.map(phoneDigits)
  const searchable = [
    fields.plate,
    fields.make,
    fields.model,
    `${fields.make} ${fields.model}`,
    fields.vin,
    fields.saleNumber,
    fields.customer,
    ...phones,
    ...phoneKeys,
    ...fields.dateLabels,
  ]
  if (matchesSearchFields(searchable, term)) return true
  const digits = phoneDigits(term)
  return digits.length >= 3 && /^[\d\s+()/.-]+$/.test(term) && phoneKeys.some((phone) => phone.includes(digits))
}
