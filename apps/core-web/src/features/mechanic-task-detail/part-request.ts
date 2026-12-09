import type { PartRequestForm } from './types'

/** Mirrors `MAX_PART_REQUEST_QTY` in core-api (mechanic/part-request-quantity.ts). */
export const MAX_PART_REQUEST_QTY = 999

export type PartRequestFieldError =
  | 'descriptionRequired'
  | 'quantityMin'
  | 'quantityMax'
  | 'quantityDecimals'

function hasMoreThanThreeDecimals(value: string): boolean {
  const fraction = value.trim().split(/[.,]/)[1]
  return fraction !== undefined && fraction.length > 3
}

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
  } else if (qty > MAX_PART_REQUEST_QTY) {
    errors.qty = 'quantityMax'
  } else if (hasMoreThanThreeDecimals(form.qty)) {
    errors.qty = 'quantityDecimals'
  }
  return errors
}

export function stepPartQuantity(current: string, delta: 1 | -1): string {
  const value = parseFloat(current)
  const base = Number.isFinite(value) ? value : 0
  return String(Math.min(MAX_PART_REQUEST_QTY, Math.max(1, Math.floor(base) + delta)))
}
