export type BankPeriodPreset = 'all' | 'month' | 'previousMonth' | 'quarter'

export type BankPeriod = { dateFrom: string; dateTo: string }

export const BANK_PERIOD_PRESETS: readonly BankPeriodPreset[] = ['month', 'previousMonth', 'quarter', 'all']

/** Local calendar date as ISO; out-of-range parts roll over (day 0 is the last day of the previous month). */
const iso = (year: number, monthIndex: number, day: number) => {
  const date = new Date(year, monthIndex, day)
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  return `${String(date.getFullYear()).padStart(4, '0')}-${mm}-${String(date.getDate()).padStart(2, '0')}`
}

/** Date range of a quick pick relative to `today`; `all` clears the range. */
export function bankPeriodForPreset(preset: BankPeriodPreset, today: Date): BankPeriod {
  const year = today.getFullYear()
  const month = today.getMonth()
  if (preset === 'month') {
    return { dateFrom: iso(year, month, 1), dateTo: iso(year, month + 1, 0) }
  }
  if (preset === 'previousMonth') {
    const start = new Date(year, month - 1, 1)
    return { dateFrom: iso(start.getFullYear(), start.getMonth(), 1), dateTo: iso(year, month, 0) }
  }
  if (preset === 'quarter') {
    const first = month - (month % 3)
    return { dateFrom: iso(year, first, 1), dateTo: iso(year, first + 3, 0) }
  }
  return { dateFrom: '', dateTo: '' }
}

export function activeBankPreset(period: BankPeriod, today: Date): BankPeriodPreset | null {
  if (!period.dateFrom && !period.dateTo) return 'all'
  return (
    BANK_PERIOD_PRESETS.find((preset) => {
      const range = bankPeriodForPreset(preset, today)
      return range.dateFrom === period.dateFrom && range.dateTo === period.dateTo
    }) ?? null
  )
}
