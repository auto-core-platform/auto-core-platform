/** From twice the current value, or half of it, a price is worth a second look. */
const DEVIATION_FACTOR = 2

export type UnitCostDeviation = {
  direction: 'higher' | 'lower'
  factor: number
  average: number
}

export function unitCostDeviation(
  enteredCost: number | undefined,
  averageCost: number | null,
): UnitCostDeviation | null {
  if (enteredCost === undefined || averageCost === null || averageCost <= 0) return null
  const factor = enteredCost / averageCost
  if (factor >= DEVIATION_FACTOR) return { direction: 'higher', factor, average: averageCost }
  if (factor <= 1 / DEVIATION_FACTOR) return { direction: 'lower', factor, average: averageCost }
  return null
}
