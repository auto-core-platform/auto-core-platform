import type { PartRequestForm } from './types'

/** Mirrors `MAX_PART_REQUEST_QTY` in core-api (mechanic/part-request-quantity.ts). */
export const MAX_PART_REQUEST_QTY = 999

export type PartRequestValidationError =
  | 'itemNoRequired'
  | 'descriptionRequired'
  | 'quantityMin'
  | 'quantityMax'
  | 'quantityDecimals'

function hasMoreThanThreeDecimals(value: string): boolean {
  const fraction = value.trim().split(/[.,]/)[1]
  return fraction !== undefined && fraction.length > 3
}

export function validatePartRequest(form: PartRequestForm): PartRequestValidationError | null {
  const qty = parseFloat(form.qty)
  if (!form.itemNo.trim()) {
    return 'itemNoRequired'
  }
  if (!form.description.trim()) {
    return 'descriptionRequired'
  }
  if (!Number.isFinite(qty) || qty < 0.01) {
    return 'quantityMin'
  }
  if (qty > MAX_PART_REQUEST_QTY) {
    return 'quantityMax'
  }
  if (hasMoreThanThreeDecimals(form.qty)) {
    return 'quantityDecimals'
  }
  return null
}
