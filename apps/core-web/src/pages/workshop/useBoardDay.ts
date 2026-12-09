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
  const [searchParams] = useSearchParams()
  const today = formatLocalDateInZone(new Date(), BOARD_TIME_ZONE)
  const date = parseBoardDate(searchParams.get('date')) ?? today

  const hrefFor = React.useCallback(
    (day: string | null) => {
      const params = new URLSearchParams(searchParams)
      if (day === null || day === today) params.delete('date')
      else params.set('date', day)
      const query = params.toString()
      return query ? `?${query}` : '?'
    },
    [searchParams, today],
  )

  return { date, isToday: date === today, hrefFor }
}
