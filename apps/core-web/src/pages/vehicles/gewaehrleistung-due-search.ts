import { normalizeForSearch } from '@/lib/format'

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

const compact = (value: string) => normalizeForSearch(value).replace(/[\s.-]+/g, '')

/** Digits only; `+43`/`0043` become the national `0`, like the API's `phone_digits`. */
export function phoneDigits(value: string): string {
  const digits = value.replace(/\D/g, '')
  if (digits.startsWith('0043')) return `0${digits.slice(4)}`
  if (digits.startsWith('43') && digits.length > 2) return `0${digits.slice(2)}`
  return digits
}

/**
 * A due-list row matches when every word of the search is found in one of its texts (any word order, so
 * "VW Golf" or "Mustermann Max" work), or when the whole search is a plate, VIN or phone number written with
 * other spaces, dashes or a country prefix.
 */
export function matchesDueSearch(fields: DueSearchFields, search: string): boolean {
  const term = normalizeForSearch(search.trim())
  if (!term) return true
  const texts = [
    fields.plate,
    fields.make,
    fields.model,
    `${fields.make} ${fields.model}`,
    fields.vin,
    fields.saleNumber,
    fields.customer,
    fields.phone,
    ...fields.dateLabels,
  ].map(normalizeForSearch)
  if (term.split(/\s+/).every((word) => texts.some((text) => text.includes(word)))) return true
  const whole = compact(term)
  if (whole && [fields.plate, fields.vin].some((value) => compact(value).includes(whole))) return true
  const digits = phoneDigits(term)
  return digits.length >= 3 && /^[\d\s+()/.-]+$/.test(term) && phoneDigits(fields.phone).includes(digits)
}
