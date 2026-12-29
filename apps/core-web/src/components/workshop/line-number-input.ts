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

/** "1.200" is twelve hundred in every field of a line; a thousands group never starts with 0. */
const GROUPED = /^[1-9]\d{0,2}([.\s])\d{3}(\1\d{3})*(,\d*)?$/
const PLAIN = /^(\d+([.,]\d*)?|[.,]\d+)$/
/** A dot before three digits that is no thousands group ("1234.500") could mean either, so it is refused. */
const UNCLEAR_DOT = /^0*[1-9]\d*\.\d{3}$/
const NEGATIVE_ERROR: Record<LineNumberKind, LineNumberError> = {
  qty: 'qtyPositive',
  price: 'priceNegative',
  hours: 'hoursNegative',
}

/** The typed number in dot notation ("1.200,5" gives "1200.5"), or null when unreadable or unclear. */
function normalizeNumber(text: string): string | null {
  if (GROUPED.test(text)) return text.replace(/[.\s]/g, '').replace(',', '.')
  return PLAIN.test(text) && !UNCLEAR_DOT.test(text) ? text.replace(',', '.') : null
}

/** Field text of a quantity or hours value: decimal comma, no thousands dot. */
export function formatLineNumberText(value: number): string {
  return String(value).replace('.', ',')
}

/** Like `formatLineNumberText` with at least two decimals; a third one is kept, never rounded away. */
export function formatLineNumberTwoDecimals(value: number): string {
  const decimals = String(value).split('.')[1] ?? ''
  return decimals.length > 2 ? formatLineNumberText(value) : value.toFixed(2).replace('.', ',')
}

/** Validates a typed quantity, price or hours value (German or English style). Never corrects the value silently. */
export function validateLineNumber(kind: LineNumberKind, raw: string): LineNumberResult {
  const text = raw.trim()
  if (text === '') {
    const emptyError = EMPTY_ERROR[kind]
    return emptyError ? { ok: false, error: emptyError } : { ok: true, value: null }
  }
  if (text.startsWith('-')) return { ok: false, error: NEGATIVE_ERROR[kind] }
  const normalized = normalizeNumber(text.replace(/^\+/, ''))
  if (normalized === null) return { ok: false, error: 'notANumber' }
  const parsed = Number(normalized)
  if (kind === 'qty' && parsed === 0) return { ok: false, error: 'qtyPositive' }
  if ((normalized.split('.')[1] ?? '').length > MAX_DECIMALS[kind]) return { ok: false, error: 'tooManyDecimals' }
  // Above the column size the API answers 400; the field keeps the typed value and says why (AUT-2495).
  if (exceedsLineItemLimit(kind, parsed)) return { ok: false, error: 'tooLarge' }
  return { ok: true, value: parsed }
}
