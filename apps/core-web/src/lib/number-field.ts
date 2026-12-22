import { parseLocalizedAmount } from '@/lib/euro-input'
import { formatQuantityLocalized } from '@/lib/format'

export type NumberFieldKind = 'amount' | 'integer' | 'year'

/** Form value of a number field holding unclear text: `Number()` of it is NaN, so it is never saved. */
export const INVALID_NUMBER = 'invalid'

/** The typed text as a number in the UI language ("12.500" = 12500 in German), or null when unclear. */
export function parseNumberText(text: string, kind: NumberFieldKind, language: string): number | null {
  if (kind === 'year') return /^\d{4}$/.test(text.trim()) ? Number(text.trim()) : null
  const value = parseLocalizedAmount(text, language)
  return kind === 'integer' && !Number.isInteger(value) ? null : value
}

/** The form value for typed text: a plain number string ("12500.5"), "" when empty, or INVALID_NUMBER. */
export function toNumberValue(text: string, kind: NumberFieldKind, language: string): string {
  if (!text.trim()) return ''
  const value = parseNumberText(text, kind, language)
  return value === null ? INVALID_NUMBER : String(value)
}

/** A stored form value as shown in the field: "12500" becomes "12.500,00"; anything else stays as it is. */
export function formatNumberValue(value: string, kind: NumberFieldKind, language: string): string {
  const number = Number(value)
  if (kind === 'year' || !value.trim() || !Number.isFinite(number)) return value
  const digits = kind === 'amount' ? 2 : 0
  return formatQuantityLocalized(number, language, { minimumFractionDigits: digits, maximumFractionDigits: digits })
}
