import { INVENTORY_UNITS } from '../inventory/inventory-unit.js';

/** Units of the fixed catalog list that are picked in fractions (AUT-2057): litres, metres, kilograms. */
const FRACTIONAL_UNITS = new Set<string>(
  INVENTORY_UNITS.filter((unit) => unit !== 'pcs' && unit !== 'set'),
);

export function isFractionalUnit(unit: string | null | undefined): boolean {
  return FRACTIONAL_UNITS.has((unit ?? '').trim().toLowerCase());
}
