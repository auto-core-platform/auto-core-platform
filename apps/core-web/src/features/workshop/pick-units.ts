import { parseDecimalInput } from '@/lib/decimal-input'
import { INVENTORY_UNITS } from '@/lib/inventory-unit'

/** Units of the fixed catalog list that are picked in fractions (AUT-2057): litres, metres, kilograms. */
const FRACTIONAL_UNITS = new Set<string>(INVENTORY_UNITS.filter((unit) => unit !== 'pcs' && unit !== 'set'))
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
export function getPickQuantityInputProps(unit: string | null | undefined, max?: number) {
  return isFractionalUnit(unit)
    ? ({ type: 'text', inputMode: 'decimal' } as const)
    : ({ type: 'number', min: '0', step: '1', inputMode: 'numeric', max: max === undefined ? undefined : String(max) } as const)
}
