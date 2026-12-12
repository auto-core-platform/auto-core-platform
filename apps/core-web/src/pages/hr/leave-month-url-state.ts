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
  /** The URL change for "offset months from now shown" (`null` = current month), for callers that batch it with other param edits. */
  const editMonthParams = useCallback(
    (offset: number | null) => (params: URLSearchParams) => {
      params.set('month', offset === null ? currentMonth : shiftMonth(month, offset))
    },
    [currentMonth, month],
  )
  const applyEdit = useCallback(
    (offset: number | null) =>
      setSearchParams((prev) => {
        const params = new URLSearchParams(prev)
        editMonthParams(offset)(params)
        return params
      }),
    [editMonthParams, setSearchParams],
  )
  const shiftMonthBy = useCallback((offset: number) => applyEdit(offset), [applyEdit])
  const goToCurrentMonth = useCallback(() => applyEdit(null), [applyEdit])
  /** Jump to a given month (YYYY-MM), e.g. the one of a fresh booking; invalid values are ignored. */
  const goToMonth = useCallback(
    (target: string) => {
      if (!parseMonthParam(target)) return
      setSearchParams((prev) => {
        const params = new URLSearchParams(prev)
        params.set('month', target)
        return params
      })
    },
    [setSearchParams],
  )
  return { month, shiftMonthBy, goToCurrentMonth, goToMonth, editMonthParams }
}
