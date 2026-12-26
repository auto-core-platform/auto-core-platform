import { useQueries } from '@tanstack/react-query'

import { fetchWorkshopPlanner, type PlannerBooking, workshopKeys } from '@/api/workshop'

/** Bookings of several planner windows (each within the 8-day API limit); `null` until all loaded. */
export function usePlannerBookings(windows: Array<{ from: string; to: string }>, enabled: boolean): PlannerBooking[] | null {
  return usePlannerBookingsResult(windows, enabled).bookings
}

/** Like {@link usePlannerBookings}, but tells a failed load apart from one still running. */
export function usePlannerBookingsResult(windows: Array<{ from: string; to: string }>, enabled: boolean) {
  return useQueries({
    queries: windows.map(({ from, to }) => ({
      queryKey: workshopKeys.planner(from, to),
      queryFn: () => fetchWorkshopPlanner(from, to),
      enabled: enabled && Boolean(from && to),
    })),
    combine: (results): { bookings: PlannerBooking[] | null; isError: boolean } => ({
      bookings:
        results.length > 0 && results.every((result) => result.isSuccess)
          ? results.flatMap((result) => result.data?.bookings ?? [])
          : null,
      isError: results.some((result) => result.isError),
    }),
  })
}
