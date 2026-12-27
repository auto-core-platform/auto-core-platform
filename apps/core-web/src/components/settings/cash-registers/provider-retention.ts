/** The provider deletes register data after three months: the first day it still has. */
export function providerDataFrom(today: string): string {
  const [year, month, day] = today.split('-').map(Number)
  const last = new Date(Date.UTC(year, month - 3, 0)).getUTCDate()
  return new Date(Date.UTC(year, month - 4, Math.min(day, last))).toISOString().slice(0, 10)
}

/** Proposed start of a period: the first day two months back, always still at the provider. */
export function defaultExportFrom(today: string): string {
  const [year, month] = today.split('-').map(Number)
  return new Date(Date.UTC(year, month - 3, 1)).toISOString().slice(0, 10)
}
