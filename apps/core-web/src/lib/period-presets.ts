export type PeriodPresetId =
  | 'previousMonth'
  | 'currentMonth'
  | 'lastQuarter'
  | 'currentQuarter'
  | 'fiscalYearToDate'

export type PeriodRange = { dateFrom: string; dateTo: string }

export const PERIOD_PRESET_IDS: readonly PeriodPresetId[] = [
  'previousMonth',
  'currentMonth',
  'lastQuarter',
  'currentQuarter',
  'fiscalYearToDate',
]

const pad = (value: number) => String(value).padStart(2, '0')

/** Local calendar date as `yyyy-MM-dd` (never UTC, so late evenings do not roll to the next day). */
export function formatLocalIsoDate(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

const monthRange = (year: number, monthIndex: number, months = 1): PeriodRange => ({
  dateFrom: formatLocalIsoDate(new Date(year, monthIndex, 1)),
  dateTo: formatLocalIsoDate(new Date(year, monthIndex + months, 0)),
})

const normalizeFiscalStart = (value: number | null | undefined) =>
  value && Number.isInteger(value) && value >= 1 && value <= 12 ? value : 1

/** Month index of the first month of the quarter (counted from the fiscal year start) containing `today`; may be negative or above 11. */
const quarterStartMonthIndex = (today: Date, fiscalStartMonth: number) =>
  today.getMonth() - (((today.getMonth() - (fiscalStartMonth - 1) + 12) % 12) % 3)

/** Date range of a quick pick; quarters and the fiscal year follow `fiscalYearStartMonth` (1-12, default January). */
export function resolvePeriodPreset(
  preset: PeriodPresetId,
  today: Date,
  fiscalYearStartMonth?: number | null,
): PeriodRange {
  const fiscalStart = normalizeFiscalStart(fiscalYearStartMonth)
  const year = today.getFullYear()
  const month = today.getMonth()
  if (preset === 'previousMonth') return monthRange(year, month - 1)
  if (preset === 'currentMonth') return monthRange(year, month)
  if (preset === 'fiscalYearToDate') {
    const startYear = month + 1 >= fiscalStart ? year : year - 1
    return {
      dateFrom: formatLocalIsoDate(new Date(startYear, fiscalStart - 1, 1)),
      dateTo: formatLocalIsoDate(today),
    }
  }
  return monthRange(year, quarterStartMonthIndex(today, fiscalStart) - (preset === 'lastQuarter' ? 3 : 0), 3)
}

const isIsoDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value)

/**
 * Moves the period one month back or forward. A full calendar month stays a full month;
 * any other range keeps its length in whole months based on its start month.
 */
export function shiftPeriodByMonth(period: PeriodRange, direction: -1 | 1): PeriodRange | null {
  if (!isIsoDate(period.dateFrom) || !isIsoDate(period.dateTo)) return null
  const [fromYear, fromMonth] = period.dateFrom.split('-').map(Number)
  const [toYear, toMonth] = period.dateTo.split('-').map(Number)
  const length = (toYear - fromYear) * 12 + (toMonth - fromMonth) + 1
  if (length < 1) return null
  return monthRange(fromYear, fromMonth - 1 + direction, length)
}

/** The quick pick whose range equals the given period, if any. */
export function matchPeriodPreset(
  period: PeriodRange,
  today: Date,
  fiscalYearStartMonth?: number | null,
): PeriodPresetId | null {
  return (
    PERIOD_PRESET_IDS.find((preset) => {
      const range = resolvePeriodPreset(preset, today, fiscalYearStartMonth)
      return range.dateFrom === period.dateFrom && range.dateTo === period.dateTo
    }) ?? null
  )
}
