/**
 * Units a catalog item can be picked in fractions of (AUT-2057). Every other unit (pieces, unknown free text)
 * is picked in whole numbers. Keep in sync with `pick-units.ts` in core-web.
 */
const FRACTIONAL_UNITS = new Set([
  'l',
  'ml',
  'cl',
  'm',
  'cm',
  'mm',
  'kg',
  'g',
  'm2',
  'm3',
]);

export function isFractionalUnit(unit: string | null | undefined): boolean {
  return FRACTIONAL_UNITS.has((unit ?? '').trim().toLowerCase());
}
