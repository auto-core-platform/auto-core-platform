/** AUT-4905: one phone number of a customer, as the API sends and takes it. */
export type CustomerPhoneNumber = {
  phone: string
  kind: 'MOBILE' | 'HOME' | 'WORK' | 'OTHER' | null
  note: string | null
}

/** Digits only; a leading `+43`/`0043` becomes the national `0`, like the API's `phone_digits`. */
export function phoneDigits(value: string): string {
  const digits = value.replace(/\D/g, '')
  const international = /^\s*(\+|00)/.test(value)
  if (international && digits.startsWith('0043')) return `0${digits.slice(4)}`
  if (international && digits.startsWith('43') && digits.length > 2) return `0${digits.slice(2)}`
  return digits
}

/** The API's match key: without the Austrian prefix and without leading zeros, so +43 664 1 and 0664 1 are equal. */
const matchKey = (value: string) =>
  value
    .replace(/\D/g, '')
    .replace(/^(?:0043|43(?=\d))/, '')
    .replace(/^0+/, '')

/** Same number in any spelling; values without digits compare by text. A blank value is never the same. */
export function isSamePhone(a: string | null | undefined, b: string | null | undefined): boolean {
  const left = (a ?? '').trim()
  const right = (b ?? '').trim()
  const key = matchKey(left)
  const otherKey = matchKey(right)
  if (key || otherKey) return key === otherKey
  return left !== '' && left === right
}

/** The preferred number of a record that carries only `phone` and the further numbers, then those. */
export function withFurtherPhones(
  phone: string | null | undefined,
  further: CustomerPhoneNumber[] | undefined,
): CustomerPhoneNumber[] {
  const preferred = (phone ?? '').trim()
  return [...(preferred ? [{ phone: preferred, kind: null, note: null }] : []), ...(further ?? [])]
}

/**
 * All numbers of a loaded customer, preferred first. An inline edit puts the new number into `phone` before
 * the list is read again, so with at most one number `phone` decides.
 */
export function customerPhoneNumbers(customer: {
  phone?: string | null
  phone_numbers?: CustomerPhoneNumber[]
}): CustomerPhoneNumber[] {
  const phone = (customer.phone ?? '').trim()
  const list = customer.phone_numbers ?? []
  if (list.length > 1 || (list[0]?.phone ?? '') === phone) return list
  return phone ? [{ phone, kind: null, note: null }] : []
}
