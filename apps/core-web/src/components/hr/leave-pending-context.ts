import type { LeaveRequest } from '@/api/hr'
import { addLocalDays } from '@/lib/format'
import { buildLeavePlannerWindows } from './leave-planned-orders'

type Range = Pick<LeaveRequest, 'startOn' | 'endOn'>

/** One date span over all open requests, so one team leave query serves every row. */
export function pendingSpan(requests: readonly Range[]): { from: string; to: string } {
  const starts = requests.map((request) => request.startOn).sort()
  const ends = requests.map((request) => request.endOn).sort()
  return { from: starts[0] ?? '', to: ends[ends.length - 1] ?? '' }
}

function mondayOf(date: string): string {
  return addLocalDays(date, -((new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7))
}

/** Planner windows of all requests, aligned to Mondays so requests in the same week share one query. */
export function pendingPlannerWindows(requests: readonly Range[], timezone: string) {
  const windows = requests.flatMap((request) =>
    buildLeavePlannerWindows(mondayOf(request.startOn), addLocalDays(mondayOf(request.endOn), 6), timezone),
  )
  return [...new Map(windows.map((window) => [window.from, window])).values()]
}

function namesWithStatus(rows: readonly LeaveRequest[], status: LeaveRequest['status']): string[] {
  return [...new Set(rows.filter((row) => row.status === status).map((row) => row.employee?.name ?? ''))]
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b))
}

/** Colleagues away during the request: approved leave apart from leave that is only requested. */
export function concurrentAbsences(request: LeaveRequest, teamLeave: readonly LeaveRequest[]) {
  const overlapping = teamLeave.filter(
    (row) => row.employeeId !== request.employeeId && row.startOn <= request.endOn && row.endOn >= request.startOn,
  )
  return { approved: namesWithStatus(overlapping, 'BOOKED'), requested: namesWithStatus(overlapping, 'REQUESTED') }
}
