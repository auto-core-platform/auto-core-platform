/** Client rules for customer fields: obvious errors never reach the server, which stays authoritative (AUT-2469). */

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const PHONE_PATTERN = /^\+?[0-9 ()/-]+$/
const MIN_PHONE_DIGITS = 6
/** Two-letter country prefix plus the national part; separators are ignored. */
const VAT_ID_PATTERN = /^[A-Za-z]{2}[A-Za-z0-9]{2,12}$/

/** True for a blank value or a plausible e-mail address. */
export function isValidCustomerEmail(value: string | null | undefined): boolean {
  const text = (value ?? '').trim()
  return text === '' || EMAIL_PATTERN.test(text)
}

/** True for a blank value or a phone with digits, spaces, `+ ( ) / -`, `+` only leading and at least 6 digits. */
export function isValidCustomerPhone(value: string | null | undefined): boolean {
  const text = (value ?? '').trim()
  if (text === '') return true
  return PHONE_PATTERN.test(text) && text.replace(/\D/g, '').length >= MIN_PHONE_DIGITS
}

/** True for a blank value or a VAT id shaped like `ATU12345678` (spaces, dots and hyphens ignored). */
export function isValidCustomerVatId(value: string | null | undefined): boolean {
  const text = (value ?? '').replace(/[\s.-]/g, '')
  return text === '' || VAT_ID_PATTERN.test(text)
}
