import { parseDecimalInput } from '@/lib/decimal-input'

/**
 * Units a part can be picked in fractions of (AUT-2057); every other unit is picked in whole numbers.
 * Keep in sync with `workshop-pick-units.ts` in core-api.
 */
const FRACTIONAL_UNITS = new Set(['l', 'ml', 'cl', 'm', 'cm', 'mm', 'kg', 'g', 'm2', 'm3'])
const MAX_DECIMALS = 3

export function isFractionalUnit(unit: string | null | undefined): boolean {
  return FRACTIONAL_UNITS.has((unit ?? '').trim().toLowerCase())
}

/** Quantity typed in the drawer ("4,5" or "4.5"); null when it is malformed, negative or has fractions the unit does not allow. */
export function parsePickQuantity(raw: string, unit: string | null | undefined): number | null {
  const parsed = parseDecimalInput(raw)
  if (parsed === null || parsed < 0) return null
  if (!isFractionalUnit(unit)) return Number.isInteger(parsed) ? parsed : null
  const factor = 10 ** MAX_DECIMALS
  return Math.abs(Math.round(parsed * factor) - parsed * factor) < 1e-6 ? parsed : null
}

/** Input attributes of the quantity field: a text field with decimal keypad for l/m, a whole-number field otherwise. */
export function getPickQuantityInputProps(unit: string | null | undefined) {
  return isFractionalUnit(unit)
    ? ({ type: 'text', inputMode: 'decimal' } as const)
    : ({ type: 'number', min: '0', step: '1', inputMode: 'numeric' } as const)
}
