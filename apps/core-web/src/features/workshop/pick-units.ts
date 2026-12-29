import { parseGermanQuantity } from '@/lib/german-quantity'
import { INVENTORY_UNITS } from '@/lib/inventory-unit'

/** Units of the fixed catalog list that are picked in fractions (AUT-2057): litres, metres, kilograms. */
const FRACTIONAL_UNITS = new Set<string>(INVENTORY_UNITS.filter((unit) => unit !== 'pcs' && unit !== 'set'))
const MAX_DECIMALS = 3

export function isFractionalUnit(unit: string | null | undefined): boolean {
  return FRACTIONAL_UNITS.has((unit ?? '').trim().toLowerCase())
}

/**
 * Quantity typed in the drawer. The drawer shows German numbers in every UI language and reads them the same way
 * ("1.200" is 1200, "4,5" and "4.5" are 4.5); null when it is malformed, negative or has fractions the unit does not allow.
 */
export function parsePickQuantity(raw: string, unit: string | null | undefined): number | null {
  const parsed = parseGermanQuantity(raw)
  if (Number.isNaN(parsed) || parsed < 0) return null
  if (!isFractionalUnit(unit)) return Number.isInteger(parsed) ? parsed : null
  const factor = 10 ** MAX_DECIMALS
  return Math.abs(Math.round(parsed * factor) - parsed * factor) < 1e-6 ? parsed : null
}

/** Input attributes of the quantity field: always text, a number input would read "1.200" as 1.2. */
export function getPickQuantityInputProps(unit: string | null | undefined) {
  return { type: 'text', inputMode: isFractionalUnit(unit) ? 'decimal' : 'numeric', 'data-pick-quantity': true } as const
}
