export type ExportPeriod = { dateFrom: string; dateTo: string }

/** Last day of the month of an ISO date (`yyyy-MM-dd`). */
export function endOfMonthIso(iso: string): string {
  const [year, month] = iso.split('-').map(Number)
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return `${iso.slice(0, 8)}${String(lastDay).padStart(2, '0')}`
}

/** "Von" after "Bis" (both set); ISO dates compare lexically. */
export function isReversedPeriod(period: ExportPeriod): boolean {
  return Boolean(period.dateFrom && period.dateTo && period.dateFrom > period.dateTo)
}

/** Applies a field change; a "Von" behind "Bis" pulls "Bis" to the end of the new "Von" month. */
export function applyPeriodPatch(current: ExportPeriod, patch: Partial<ExportPeriod>): ExportPeriod {
  const next = { ...current, ...patch }
  if (patch.dateFrom && !patch.dateTo && isReversedPeriod(next)) {
    return { ...next, dateTo: endOfMonthIso(patch.dateFrom) }
  }
  return next
}

/** The period to query while the typed one is reversed and nothing valid was sent yet. */
export function fallbackQueryPeriod(period: ExportPeriod): ExportPeriod {
  return isReversedPeriod(period) ? { dateFrom: period.dateFrom, dateTo: endOfMonthIso(period.dateFrom) } : period
}
