import { parseDecimalInput } from '@/lib/decimal-input'
import { parseEuroInput } from '@/lib/euro-input'

export type LineNumberKind = 'qty' | 'price' | 'hours'

/** i18n keys (workshop, `taskLineEditor.error.*`) of an invalid line number. */
export type LineNumberError = 'qtyPositive' | 'priceNegative' | 'hoursNegative' | 'notANumber' | 'tooManyDecimals'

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

/** Price in German or English style ("1.200" = 1200, "1.234,50"); at most 2 decimals, never corrected silently. */
function validatePrice(raw: string): LineNumberResult {
  const text = raw.trim()
  if (text.startsWith('-')) return { ok: false, error: 'priceNegative' }
  const parsed = parseEuroInput(text)
  if (parsed !== null) return { ok: true, value: parsed }
  return { ok: false, error: /,\d{3,}$/.test(text) ? 'tooManyDecimals' : 'notANumber' }
}

/** Validates a typed quantity, price or hours value (comma or dot). Never corrects the value silently. */
export function validateLineNumber(kind: LineNumberKind, raw: string): LineNumberResult {
  if (raw.trim() === '') {
    const emptyError = EMPTY_ERROR[kind]
    return emptyError ? { ok: false, error: emptyError } : { ok: true, value: null }
  }
  if (kind === 'price') return validatePrice(raw)
  const parsed = parseDecimalInput(raw)
  if (parsed === null) return { ok: false, error: 'notANumber' }
  if (kind === 'qty' && parsed <= 0) return { ok: false, error: 'qtyPositive' }
  if (kind === 'hours' && parsed < 0) return { ok: false, error: 'hoursNegative' }
  if (decimalPlaces(raw) > MAX_DECIMALS[kind]) return { ok: false, error: 'tooManyDecimals' }
  return { ok: true, value: parsed }
}
