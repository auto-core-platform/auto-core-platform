import { INVENTORY_UNITS } from '@/lib/inventory-unit'
import { formatNumberDraft, parseLocalizedNumber } from '@/lib/localized-number'

/** Units of the fixed catalog list that are picked in fractions (AUT-2057): litres, metres, kilograms. */
const FRACTIONAL_UNITS = new Set<string>(INVENTORY_UNITS.filter((unit) => unit !== 'pcs' && unit !== 'set'))
const MAX_DECIMALS = 3

export function isFractionalUnit(unit: string | null | undefined): boolean {
  return FRACTIONAL_UNITS.has((unit ?? '').trim().toLowerCase())
}

/**
 * Quantity typed in the drawer, read the way the page shows numbers ("1.200" is 1200 in German, "4,5" and "4.5" are 4.5);
 * null when it is malformed, ambiguous, negative or has fractions the unit does not allow.
 */
export function parsePickQuantity(raw: string, unit: string | null | undefined, language: string): number | null {
  const result = parseLocalizedNumber(raw, language)
  if (result.status !== 'ok' || result.value < 0) return null
  const parsed = result.value
  if (!isFractionalUnit(unit)) return Number.isInteger(parsed) ? parsed : null
  const factor = 10 ** MAX_DECIMALS
  return Math.abs(Math.round(parsed * factor) - parsed * factor) < 1e-6 ? parsed : null
}

/** The two readings of a text the UI language cannot decide on ("1.200" in English); null when it is not ambiguous. */
export function getPickQuantityReadings(raw: string, language: string) {
  const result = parseLocalizedNumber(raw, language)
  return result.status === 'ambiguous' ? result : null
}

/** Whether a field holds something to book; an ambiguous text counts, so that confirming explains it. */
export function hasPickQuantity(raw: string, language: string): boolean {
  const result = parseLocalizedNumber(raw, language)
  return result.status === 'ambiguous' || (result.status === 'ok' && result.value > 0)
}

/** Pre-filled field text of a quantity, at most 3 decimals, which `parsePickQuantity` reads back unchanged. */
export function formatPickQuantityDraft(value: number, language: string): string {
  const factor = 10 ** MAX_DECIMALS
  return formatNumberDraft(Math.round(value * factor) / factor, language)
}

/** Input attributes of the quantity field: always text, a number input would read "1.200" as 1.2. */
export function getPickQuantityInputProps(unit: string | null | undefined) {
  return { type: 'text', inputMode: isFractionalUnit(unit) ? 'decimal' : 'numeric', 'data-pick-quantity': true } as const
}
