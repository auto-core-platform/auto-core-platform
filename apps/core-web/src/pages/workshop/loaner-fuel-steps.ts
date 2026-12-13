/** Fuel gauge steps in eighths; the stored value stays integer percent. */
export const LOANER_FUEL_STEPS = [
  { percent: 0, label: null, key: 'empty' },
  { percent: 13, label: '⅛', key: 'eighth' },
  { percent: 25, label: '¼', key: 'quarter' },
  { percent: 38, label: '⅜', key: 'threeEighths' },
  { percent: 50, label: '½', key: 'half' },
  { percent: 63, label: '⅝', key: 'fiveEighths' },
  { percent: 75, label: '¾', key: 'threeQuarters' },
  { percent: 88, label: '⅞', key: 'sevenEighths' },
  { percent: 100, label: null, key: 'full' },
] as const
