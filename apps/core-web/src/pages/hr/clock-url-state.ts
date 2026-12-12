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
 * Resolves the employee from `?employee=`. While the options are still loading the URL value is trusted;
 * an unknown or inactive id (not in the loaded options) falls back to the own employee.
 */
export function resolveEmployeeParam(
  param: string | null,
  options: readonly { id: string }[],
  fallbackId: string,
): string {
  if (!param) return fallbackId
  if (options.length === 0) return fallbackId
  return options.some((option) => option.id === param) ? param : fallbackId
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

/** Selected day from `?day=`, falling back to `today` when missing or invalid. */
export function useSelectedDay(today: string) {
  const [dayParam, setDay] = useSearchParamValue('day')
  return [parseDayParam(dayParam) ?? today, setDay] as const
}
