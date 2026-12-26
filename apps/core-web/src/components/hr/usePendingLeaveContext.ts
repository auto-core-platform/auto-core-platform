import { useMemo } from 'react'

import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { type LeaveRequest, useTeamLeave } from '@/api/hr'
import { useSiteDirectory } from '@/api/sites'
import { pendingPlannerWindows, pendingSpan } from './leave-pending-context'
import { usePlannerBookingsResult } from './usePlannerBookings'

/** What a manager needs to decide, loaded once for all open requests (call only while there are some). */
export function usePendingLeaveContext(pending: readonly LeaveRequest[], timezone: string, employeesLoading: boolean) {
  const access = useAccess()
  const showsOrders = can(access, 'workshop.planner.read')
  const span = pendingSpan(pending)
  const teamLeave = useTeamLeave(span.from, span.to)
  const windows = useMemo(() => pendingPlannerWindows(pending, timezone), [pending, timezone])
  const planner = usePlannerBookingsResult(windows, showsOrders)
  // The planner only answers for the active site; unknown while the site list loads, limited when it fails.
  const sites = useSiteDirectory(showsOrders)
  const severalSites = sites.data ? sites.data.length > 1 : sites.isError || undefined
  return {
    timezone,
    employeesLoading,
    severalSites,
    teamLeave: { rows: teamLeave.data, isError: teamLeave.isError },
    planner: showsOrders ? planner : null,
  }
}

export type PendingLeaveContext = ReturnType<typeof usePendingLeaveContext>
