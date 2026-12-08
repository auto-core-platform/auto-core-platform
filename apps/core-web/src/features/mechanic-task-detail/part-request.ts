import type { PartRequestForm } from './types'

export type PartRequestFieldError = 'descriptionRequired' | 'quantityMin'

export type PartRequestFieldErrors = Partial<Record<'description' | 'qty', PartRequestFieldError>>

/** The part number is optional: parts staff resolve it when the mechanic does not know it (AUT-1484). */
export function validatePartRequest(form: PartRequestForm): PartRequestFieldErrors {
  const errors: PartRequestFieldErrors = {}
  if (!form.description.trim()) {
    errors.description = 'descriptionRequired'
  }
  const qty = parseFloat(form.qty)
  if (!Number.isFinite(qty) || qty < 0.01) {
    errors.qty = 'quantityMin'
  }
  return errors
}

export function stepPartQuantity(current: string, delta: 1 | -1): string {
  const value = parseFloat(current)
  const base = Number.isFinite(value) ? value : 0
  return String(Math.max(1, Math.floor(base) + delta))
}
