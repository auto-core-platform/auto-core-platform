import { useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/

/** Accepts only real calendar months (YYYY-MM); anything else falls back to the default. */
export function parseMonthParam(value: string | null): string | null {
  return value && MONTH_PATTERN.test(value) ? value : null
}

export function shiftMonth(month: string, offset: number): string {
  const [yearText, monthText] = month.split('-')
  const shifted = new Date(Date.UTC(Number(yearText), Number(monthText) - 1 + offset, 1))
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}`
}

/** Team calendar month from `?month=` (else the tenant's current month); changes add a history entry so Back restores the earlier month. */
export function useLeaveMonth(currentMonth: string) {
  const [searchParams, setSearchParams] = useSearchParams()
  const month = parseMonthParam(searchParams.get('month')) ?? currentMonth
  const setMonth = useCallback(
    (next: string) => {
      setSearchParams((prev) => {
        const params = new URLSearchParams(prev)
        params.set('month', next)
        return params
      })
    },
    [setSearchParams],
  )
  const shiftMonthBy = useCallback((offset: number) => setMonth(shiftMonth(month, offset)), [month, setMonth])
  const goToCurrentMonth = useCallback(() => setMonth(currentMonth), [currentMonth, setMonth])
  return { month, shiftMonthBy, goToCurrentMonth }
}
