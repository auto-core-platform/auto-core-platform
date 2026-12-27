import type { CreateInventoryItemInput } from '@/api/inventory'
import { hasTooManyPriceDecimals, storedUnitPriceText } from '@/lib/unit-price'
import { getBadRequestFields } from '@/api/api-error'
import { getErrorCode, getErrorStatus } from '@/lib/error-utils'
import { eanConflictOf, type EanConflict } from '@/components/inventory/item-numbers'

export type AddItemField = 'sku' | 'name' | 'cost_price' | 'retail_price'
/** Error kinds shown at a field; the dialog maps them to its copy. */
export type AddItemFieldError = 'required' | 'priceMin' | 'tooPrecise' | 'skuTaken' | 'invalid'
export type AddItemFieldErrors = Partial<Record<AddItemField, AddItemFieldError>>

/** A refused create handed back to the dialog: what was entered and what the server objected to. */
export type AddItemDraft = { payload: CreateInventoryItemInput; errors: AddItemFieldErrors; eanConflict?: EanConflict | null }

const FIELDS: AddItemField[] = ['sku', 'name', 'cost_price', 'retail_price']

/** The simple checks the dialog runs before it submits: required fields after trimming, prices of zero or more. */
export function validateAddItem(raw: { sku: string; name: string; cost_price: string; retail_price: string }): {
  errors: AddItemFieldErrors
  input?: Omit<CreateInventoryItemInput, 'brandId'>
} {
  const sku = raw.sku.trim()
  const name = raw.name.trim()
  const errors: AddItemFieldErrors = {}
  if (!sku) errors.sku = 'required'
  if (!name) errors.name = 'required'
  const prices = {} as Record<'cost_price' | 'retail_price', number>
  for (const field of ['cost_price', 'retail_price'] as const) {
    const text = raw[field].trim()
    const value = Number(text)
    if (!text || !Number.isFinite(value)) errors[field] = 'required'
    else if (value < 0) errors[field] = 'priceMin'
    else if (field === 'cost_price' && hasTooManyPriceDecimals(storedUnitPriceText(text))) errors[field] = 'tooPrecise'
    else prices[field] = value
  }
  if (Object.keys(errors).length > 0) return { errors }
  return { errors, input: { sku, name, cost_price: prices.cost_price, retail_price: prices.retail_price } }
}

/** The shown errors: a purchase price with too many decimals is marked while typing (AUT-3264). */
export function liveAddItemErrors(errors: AddItemFieldErrors, costText: string): AddItemFieldErrors {
  return hasTooManyPriceDecimals(storedUnitPriceText(costText)) ? { ...errors, cost_price: 'tooPrecise' } : errors
}

/** Maps a refused create onto fields: a 400 names its fields, a 409 means the SKU exists. */
export function describeAddItemFieldErrors(error: unknown): AddItemFieldErrors {
  if (eanConflictOf(error)) return {}
  // A similar number is no field error: the reopened dialog looks it up and asks for the confirmation (AUT-3130).
  if (getErrorCode(error) === 'INVENTORY_ITEM_SKU_SIMILAR') return {}
  if (getErrorStatus(error) === 409) return { sku: 'skuTaken' }
  const errors: AddItemFieldErrors = {}
  for (const field of getBadRequestFields(error)) {
    if ((FIELDS as string[]).includes(field)) errors[field as AddItemField] = field.endsWith('_price') ? 'priceMin' : 'invalid'
  }
  return errors
}
