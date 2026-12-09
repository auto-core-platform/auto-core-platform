import * as React from 'react'
import { useSearchParams } from 'react-router-dom'
import { addLocalDays } from '@/features/workshop/planner/planner-time'
import { formatLocalDateInZone } from '@/lib/format/timezone'

export const BOARD_TIME_ZONE = 'Europe/Vienna'

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/** A real calendar date in `YYYY-MM-DD` form; anything else (bad URL input) is ignored. */
export function parseBoardDate(value: string | null): string | null {
  if (!value || !ISO_DATE.test(value)) return null
  return addLocalDays(value, 0) === value ? value : null
}

/** Board day from `?date=`, falling back to today in Vienna. Today keeps the URL clean (no `date`). */
export function useBoardDay() {
  const [searchParams, setSearchParams] = useSearchParams()
  const today = formatLocalDateInZone(new Date(), BOARD_TIME_ZONE)
  const date = parseBoardDate(searchParams.get('date')) ?? today

  const setDate = React.useCallback(
    (next: string) => {
      setSearchParams(
        (current) => {
          const params = new URLSearchParams(current)
          if (next === today) params.delete('date')
          else params.set('date', next)
          return params
        },
        { replace: true },
      )
    },
    [setSearchParams, today],
  )

  return { date, isToday: date === today, setDate }
}
