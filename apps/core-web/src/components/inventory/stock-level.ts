import { isWholeNumberUnit } from '@/lib/inventory-unit'
import { parseQuantityInput } from '@/pages/purchase-orders/quantity-input'

/** Mirrors MAX_STOCK_LEVEL_QUANTITY in core-api (inventory/catalog-item-stock-level.ts). */
const MAX_STOCK_LEVEL_QUANTITY = 1_000_000

export type StockLevelDraft = { minStock: string; refillTo: string }
export type StockLevelError = 'invalid' | 'whole' | 'needsMin' | 'belowMin'
export type StockLevelErrors = { minStock?: StockLevelError; refillTo?: StockLevelError }

export const EMPTY_STOCK_LEVEL: StockLevelDraft = { minStock: '', refillTo: '' }

type Field = { value: number | null; error?: StockLevelError }

function readQuantity(text: string, whole: boolean): Field {
  if (!text.trim()) return { value: null }
  const value = parseQuantityInput(text)
  if (value === null || value < 0 || value > MAX_STOCK_LEVEL_QUANTITY) return { value: null, error: 'invalid' }
  if (whole && !Number.isInteger(value)) return { value: null, error: 'whole' }
  return { value }
}

function refillError(min: Field, refill: Field): StockLevelError | undefined {
  if (refill.error || refill.value === null || min.error) return refill.error
  if (min.value === null) return 'needsMin'
  return refill.value < min.value ? 'belowMin' : undefined
}

/** The typed minimum and refill quantity; empty means none. Pieces and sets are whole numbers, as on the server. */
export function parseStockLevel(draft: StockLevelDraft, unit: string) {
  const whole = isWholeNumberUnit(unit)
  const min = readQuantity(draft.minStock, whole)
  const refill = readQuantity(draft.refillTo, whole)
  const errors: StockLevelErrors = {}
  if (min.error) errors.minStock = min.error
  const refillProblem = refillError(min, refill)
  if (refillProblem) errors.refillTo = refillProblem
  return { values: { min_stock: min.value, refill_to: refill.value }, errors, valid: Object.keys(errors).length === 0 }
}

/** Request fields of an edit: both are sent when either was touched, so the server checks them as a pair. */
export function changedStockLevel(base: StockLevelDraft & { unit: string }, next: StockLevelDraft & { unit: string }) {
  if (base.minStock === next.minStock && base.refillTo === next.refillTo) return {}
  return parseStockLevel(next, next.unit).values
}
