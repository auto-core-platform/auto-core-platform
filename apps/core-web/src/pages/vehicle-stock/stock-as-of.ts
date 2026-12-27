import { isCalendarDateInput, todayInputValue } from '@/lib/date-utils'

export type StockAsOfError = 'asOfInvalid' | 'asOfFuture'

/** Last day of the month before `today` (`YYYY-MM-DD`). */
export function lastMonthEnd(today: string): string {
  const [year, month] = today.split('-').map(Number)
  return todayInputValue(new Date(year, month - 1, 0))
}

/** 31 December of the year before `today`. */
export function lastYearEnd(today: string): string {
  return `${Number(today.slice(0, 4)) - 1}-12-31`
}

/**
 * Stichtag of the stock age report; `urlValue` is empty for today. `param` is what the API is asked
 * for: only a past day, so that today stays the live report.
 */
export function resolveStockAsOf(urlValue: string, today: string = todayInputValue()) {
  const day = urlValue || today
  const error: StockAsOfError | undefined = !isCalendarDateInput(day) ? 'asOfInvalid' : day > today ? 'asOfFuture' : undefined
  const past = !error && day < today
  return { today, day, error, past, param: past ? day : undefined }
}

export type StockAsOf = ReturnType<typeof resolveStockAsOf>
