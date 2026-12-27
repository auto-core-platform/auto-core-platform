export const CUSTOMER_PAYMENT_TERMS_MAX_DAYS = 365
export const CUSTOMER_PAYMENT_TERMS_TEXT_MAX_LENGTH = 1000

export type PaymentTermsDaysError = 'integer' | 'range'

/** A blank field means "no customer terms" (the legal-entity default applies). */
export function validatePaymentTermsDays(value: unknown): PaymentTermsDaysError | null {
  if (value === null || value === undefined || value === '') return null
  const days = Number(value)
  if (!Number.isInteger(days)) return 'integer'
  if (days < 0 || days > CUSTOMER_PAYMENT_TERMS_MAX_DAYS) return 'range'
  return null
}

/** Form value to API value: blank clears the terms on an edit (null) and is left out on a create. */
export function toPaymentTermsDays(value: unknown, isEdit: boolean): number | null | undefined {
  if (value === null || value === undefined || value === '') return isEdit ? null : undefined
  return Number(value)
}

export function toPaymentTermsText(value: string | null | undefined, isEdit: boolean): string | null | undefined {
  const text = value?.trim() ?? ''
  return text || (isEdit ? null : undefined)
}

/** Form value of the credit limit: blank is no limit; comma and point both separate the cents. */
export function toCreditLimit(value: unknown, isEdit: boolean): number | null | undefined {
  if (value === null || value === undefined || value === '') return isEdit ? null : undefined
  return Number(String(value).replace(',', '.'))
}

export function isValidCreditLimit(value: unknown): boolean {
  if (value === null || value === undefined || value === '') return true
  return /^\d{1,10}([.,]\d{1,2})?$/.test(String(value).trim())
}

/** Form value of the parts discount: blank is none; comma and point both separate the decimals. */
export function toDiscountPercent(value: unknown, isEdit: boolean): number | null | undefined {
  return toCreditLimit(value, isEdit)
}

/** 0 to 100 percent with up to two decimals, or blank. */
export function isValidDiscountPercent(value: unknown): boolean {
  if (value === null || value === undefined || value === '') return true
  const text = String(value).trim().replace(',', '.')
  return /^\d{1,3}(\.\d{1,2})?$/.test(text) && Number(text) <= 100
}
