import { vinProblem } from '@/components/vehicles/vehicle-vin'
import { isInvalidPickerlInput } from '@/features/vehicle-stock/pickerl-month'
import { INVALID_NUMBER } from '@/lib/number-field'

/** Same rules as the API (AUT-1692): trimmed text, 17-character VIN without I/O/Q, year <= next year. */

export type PurchaseIdentityForm = { vin: string; make: string; model: string; year: string }
export type PurchaseIdentityErrors = Partial<
  Record<'vin' | 'make' | 'model' | 'year', 'vinLength' | 'vinCharset' | 'makeRequired' | 'modelRequired' | 'yearTooLate'>
>

export function normalizePurchaseVin(value: string): string {
  return value.replace(/[\s-]+/g, '').toUpperCase()
}

export function maxPurchaseYear(now: Date = new Date()): number {
  return now.getUTCFullYear() + 1
}

/** Only fields the user typed into are flagged; an untouched empty field keeps the existing required hint. */
export function validatePurchaseIdentity(
  form: PurchaseIdentityForm,
  now: Date = new Date(),
): PurchaseIdentityErrors {
  const errors: PurchaseIdentityErrors = {}
  const vinReason = form.vin === '' ? null : normalizePurchaseVin(form.vin) === '' ? 'length' : vinProblem(form.vin)
  if (vinReason) errors.vin = vinReason === 'charset' ? 'vinCharset' : 'vinLength'
  if (form.make !== '' && form.make.trim() === '') errors.make = 'makeRequired'
  if (form.model !== '' && form.model.trim() === '') errors.model = 'modelRequired'
  const year = Number(form.year)
  if (form.year.trim() !== '' && year > maxPurchaseYear(now)) errors.year = 'yearTooLate'
  return errors
}

/** aria props that tie an input to its inline error (see PurchaseFieldError). */
export function purchaseFieldA11y(errors: PurchaseIdentityErrors, field: keyof PurchaseIdentityErrors) {
  return {
    'aria-invalid': Boolean(errors[field]),
    'aria-describedby': errors[field] ? `purchase-${field}-invalid` : undefined,
  }
}

/** Canonical identity values for the payload, or null while one is blank or invalid. */
export function toPurchaseIdentity(form: PurchaseIdentityForm) {
  const vin = normalizePurchaseVin(form.vin)
  const make = form.make.trim()
  const model = form.model.trim()
  const valid = vin && make && model && Object.keys(validatePurchaseIdentity(form)).length === 0
  return valid ? { vin, make, model } : null
}

/** A price, mileage or Pickerl month holds unclear text (see NumberField); such a form is not saved or received. */
export function hasInvalidPurchaseNumber(form: {
  purchase_price: string
  mileage?: string
  contained_nova_amount?: string
  pickerl_valid_until?: string
}): boolean {
  return (
    [form.purchase_price, form.mileage, form.contained_nova_amount].includes(INVALID_NUMBER) ||
    isInvalidPickerlInput(form.pickerl_valid_until)
  )
}

export type PurchaseRequiredField = 'seller' | 'vin' | 'make' | 'model' | 'year' | 'purchasePrice'

export type PurchaseRequiredForm = PurchaseIdentityForm & {
  seller_type: 'VENDOR' | 'CUSTOMER'
  vendor_id: string
  customer_id: string
  purchase_price: string
}

/** Required fields that block autosave and receiving, in form order. Mirrors what `toPayload` needs. */
export function missingPurchaseFields(form: PurchaseRequiredForm): PurchaseRequiredField[] {
  const missing: PurchaseRequiredField[] = []
  const sellerId = form.seller_type === 'VENDOR' ? form.vendor_id : form.customer_id
  if (!sellerId) missing.push('seller')
  if (!form.vin.trim() || validatePurchaseIdentity(form).vin) missing.push('vin')
  if (!form.make.trim()) missing.push('make')
  if (!form.model.trim()) missing.push('model')
  if (!Number(form.year)) missing.push('year')
  if (!Number(form.purchase_price)) missing.push('purchasePrice')
  return missing
}
