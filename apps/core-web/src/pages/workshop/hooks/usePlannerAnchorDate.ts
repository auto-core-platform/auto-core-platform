import * as React from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  initialPlannerAnchorDate,
  isPlannerDateSearchParam,
} from '@/features/workshop/planner/planner-anchor-date'
import { addLocalDays, formatLocalDate } from '@/features/workshop/planner/planner-time'

export function usePlannerAnchorDate(settingsTimezone: string | undefined) {
  const [searchParams, setSearchParams] = useSearchParams()
  const dateParam = searchParams.get('date')
  const defaultTimezone = settingsTimezone ?? 'Europe/Vienna'

  const [todayDate, setTodayDate] = React.useState(() =>
    initialPlannerAnchorDate(null, defaultTimezone),
  )

  React.useEffect(() => {
    if (settingsTimezone) setTodayDate(formatLocalDate(new Date(), settingsTimezone))
  }, [settingsTimezone])

  const anchorDate = isPlannerDateSearchParam(dateParam) ? dateParam : todayDate

  const setAnchorDate = React.useCallback(
    (date: string) => {
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current)
          next.set('date', date)
          return next
        },
        { replace: true },
      )
    },
    [setSearchParams],
  )

  const shiftAnchor = React.useCallback(
    (days: number) => setAnchorDate(addLocalDays(anchorDate, days)),
    [anchorDate, setAnchorDate],
  )

  return { anchorDate, setAnchorDate, shiftAnchor }
}
