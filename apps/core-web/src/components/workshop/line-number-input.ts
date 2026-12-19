import { parseDecimalInput } from '@/lib/decimal-input'
import { exceedsLineItemLimit } from './task-line-item-limits'

export type LineNumberKind = 'qty' | 'price' | 'hours'

/** i18n keys (workshop, `taskLineEditor.error.*`) of an invalid line number. */
export type LineNumberError = 'qtyPositive' | 'priceNegative' | 'hoursNegative' | 'notANumber' | 'tooManyDecimals' | 'tooLarge'

export type LineNumberResult = { ok: true; value: number | null } | { ok: false; error: LineNumberError }

const MAX_DECIMALS: Record<LineNumberKind, number> = { qty: 3, price: 2, hours: 2 }
const EMPTY_ERROR: Record<LineNumberKind, LineNumberError | null> = {
  qty: 'qtyPositive',
  price: 'priceNegative',
  hours: null,
}

function decimalPlaces(text: string): number {
  const fraction = text.trim().split(/[.,]/)[1] ?? ''
  return fraction.length
}

/** Validates a typed quantity, price or hours value (comma or dot). Never corrects the value silently. */
export function validateLineNumber(kind: LineNumberKind, raw: string): LineNumberResult {
  if (raw.trim() === '') {
    const emptyError = EMPTY_ERROR[kind]
    return emptyError ? { ok: false, error: emptyError } : { ok: true, value: null }
  }
  const parsed = parseDecimalInput(raw)
  if (parsed === null) return { ok: false, error: 'notANumber' }
  if (kind === 'qty' && parsed <= 0) return { ok: false, error: 'qtyPositive' }
  if (kind === 'price' && parsed < 0) return { ok: false, error: 'priceNegative' }
  if (kind === 'hours' && parsed < 0) return { ok: false, error: 'hoursNegative' }
  if (decimalPlaces(raw) > MAX_DECIMALS[kind]) return { ok: false, error: 'tooManyDecimals' }
  // Above the column size the API answers 400; the field keeps the typed value and says why (AUT-2495).
  if (exceedsLineItemLimit(kind, parsed)) return { ok: false, error: 'tooLarge' }
  return { ok: true, value: parsed }
}
