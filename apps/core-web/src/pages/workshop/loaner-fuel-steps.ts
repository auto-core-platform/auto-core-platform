/** Fuel gauge steps in eighths; the stored value stays integer percent. */
export const LOANER_FUEL_STEPS = [
  { percent: 0, key: 'empty' },
  { percent: 13, key: 'eighth' },
  { percent: 25, key: 'quarter' },
  { percent: 38, key: 'threeEighths' },
  { percent: 50, key: 'half' },
  { percent: 63, key: 'fiveEighths' },
  { percent: 75, key: 'threeQuarters' },
  { percent: 88, key: 'sevenEighths' },
  { percent: 100, key: 'full' },
] as const
