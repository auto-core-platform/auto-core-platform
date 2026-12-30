import { useMemo } from 'react'
import { useQueries, type UseQueryResult } from '@tanstack/react-query'
import { fetchWorkshopPlanner, workshopKeys, type PlannerGridResponse } from '@/api/workshop'
import { addLocalDays, formatLocalDate, localDateRangeToUtc } from './planner-time'

/** The planner endpoint takes at most 8 × 24 h; 7 local days stay below that over a clock change. */
const DAYS_PER_QUERY = 7
const MAX_QUERIES = 8

/**
 * Query ranges covering every local day of the chosen window: none without a start, null when the window is too long
 * to check. An open or reversed end checks the start day.
 */
export function plannerSlotRanges(startAt: string, endAt: string, timezone: string): { from: string; to: string }[] | null {
  if (!startAt) return []
  const first = formatLocalDate(new Date(startAt), timezone)
  const lastInstant = endAt && new Date(endAt) > new Date(startAt) ? new Date(new Date(endAt).getTime() - 1) : new Date(startAt)
  const end = addLocalDays(formatLocalDate(lastInstant, timezone), 1)
  const ranges: { from: string; to: string }[] = []
  for (let day = first; day < end; day = addLocalDays(day, DAYS_PER_QUERY)) {
    if (ranges.length === MAX_QUERIES) return null
    const next = addLocalDays(day, DAYS_PER_QUERY)
    ranges.push(localDateRangeToUtc(day, next < end ? next : end, timezone))
  }
  return ranges
}

export type PlannerSlotCheckStatus = 'loading' | 'error' | 'tooLong' | 'ready'

function combineSlotDays(results: UseQueryResult<PlannerGridResponse>[]) {
  const failed = results.filter((result) => result.isError && !result.data)
  const loading = results.some((result) => result.isPending || (result.isFetching && !result.data))
  return {
    status: (loading ? 'loading' : failed.length > 0 ? 'error' : 'ready') as PlannerSlotCheckStatus,
    bookings: results.flatMap((result) => result.data?.bookings ?? []),
    employeesAway: results.flatMap((result) => result.data?.employeesAway ?? []),
    onlineRequests: results.flatMap((result) => result.data?.onlineRequests ?? []),
    retry: () => failed.forEach((result) => void result.refetch()),
  }
}

/** Bookings and absences of the dates chosen in the create sheet, loaded for those dates (AUT-4119). */
export function usePlannerSlotDayData(startAt: string, endAt: string, timezone: string) {
  const ranges = useMemo(() => plannerSlotRanges(startAt, endAt, timezone), [startAt, endAt, timezone])
  // Same cache keys as the planner view, so planner invalidations reach these queries too.
  const data = useQueries({
    queries: (ranges ?? []).map(({ from, to }) => ({
      queryKey: workshopKeys.planner(from, to),
      queryFn: () => fetchWorkshopPlanner(from, to),
    })),
    combine: combineSlotDays,
  })
  return ranges ? data : { ...data, status: 'tooLong' as const }
}
