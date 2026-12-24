import { useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/

/** Accepts only real calendar days (YYYY-MM-DD); anything else falls back to the default. */
export function parseDayParam(value: string | null): string | null {
  if (!value || !DAY_PATTERN.test(value)) return null
  const date = new Date(`${value}T00:00:00Z`)
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? null : value
}

/**
 * Resolves the employee from `?employee=`. An id that is not among the options selects nobody (never a silent
 * switch to another person); it is `unknown` once the options are loaded, not while they are loading or failed.
 */
export function resolveEmployeeParam(
  param: string | null,
  options: readonly { id: string }[],
  fallbackId: string,
  optionsReady: boolean,
): { id: string; unknown: boolean } {
  if (!param) return { id: fallbackId, unknown: false }
  if (options.some((option) => option.id === param)) return { id: param, unknown: false }
  return { id: '', unknown: optionsReady }
}

/** Reads/writes one URL search param; changes create a history entry so Back restores the earlier selection. */
export function useSearchParamValue(name: string) {
  const [searchParams, setSearchParams] = useSearchParams()
  const value = searchParams.get(name)
  const setValue = useCallback(
    (next: string) => {
      setSearchParams((prev) => {
        const params = new URLSearchParams(prev)
        params.set(name, next)
        return params
      })
    },
    [name, setSearchParams],
  )
  return [value, setValue] as const
}

/** Selected day (`?day=`, else today) plus a setter for employee and day in ONE navigation (two functional updates in one handler would drop the first). */
export function useDaySelection(today: string) {
  const [, setSearchParams] = useSearchParams()
  const [dayParam, setSelectedDay] = useSearchParamValue('day')
  const selectedDay = parseDayParam(dayParam) ?? today
  const selectEmployeeAndDay = useCallback(
    (employeeId: string, day: string) => {
      setSearchParams((prev) => {
        const params = new URLSearchParams(prev)
        params.set('employee', employeeId)
        params.set('day', day)
        return params
      })
    },
    [setSearchParams],
  )
  return { selectedDay, setSelectedDay, selectEmployeeAndDay }
}

export type AttendanceView = 'day' | 'month' | 'rules'

/** Search string of one employee's day view; keeps the other params (the month), drops `view`. */
export function employeeDaySearch(current: URLSearchParams, employeeId: string, day: string): string {
  const params = new URLSearchParams(current)
  params.delete('view')
  params.set('employee', employeeId)
  params.set('day', day)
  return `?${params.toString()}`
}

/** Day, month or limits view (`?view=month|rules`, default day); `openDay` jumps from a month row to that employee's day in ONE navigation. */
export function useAttendanceView() {
  const [searchParams, setSearchParams] = useSearchParams()
  const param = searchParams.get('view')
  const view: AttendanceView = param === 'month' || param === 'rules' ? param : 'day'
  const setView = useCallback(
    (next: AttendanceView) =>
      setSearchParams((prev) => {
        const params = new URLSearchParams(prev)
        if (next === 'day') params.delete('view')
        else params.set('view', next)
        return params
      }),
    [setSearchParams],
  )
  const openDay = useCallback(
    (employeeId: string, day: string) =>
      setSearchParams((prev) => new URLSearchParams(employeeDaySearch(prev, employeeId, day))),
    [setSearchParams],
  )
  return { view, setView, openDay }
}

/** Month row with its days shown (`?details=<employeeId>`), so Back from a day finds it open again; toggling adds no history entry. */
export function useExpandedEmployee() {
  const [searchParams, setSearchParams] = useSearchParams()
  const expandedId = searchParams.get('details')
  const toggle = useCallback(
    (employeeId: string) =>
      setSearchParams(
        (prev) => {
          const params = new URLSearchParams(prev)
          if (params.get('details') === employeeId) params.delete('details')
          else params.set('details', employeeId)
          return params
        },
        { replace: true },
      ),
    [setSearchParams],
  )
  return [expandedId, toggle] as const
}
