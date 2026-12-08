import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useWorkshopPlannerBookings } from '@/api/workshop'
import {
  buildLeavePlannerWindows,
  findPlannedOrderConflicts,
  plannerLinkForDate,
  type PlannedOrderConflict,
} from './leave-planned-orders'

/** Open planned orders of the employee within the leave range (none without planner read access). */
export function useLeavePlannedOrders(
  employeeId: string,
  startOn: string,
  endOn: string,
  timezone: string,
  enabled: boolean,
): { conflicts: PlannedOrderConflict[]; notify: () => void } {
  const { t } = useTranslation('hr')
  const navigate = useNavigate()
  const allowed = can(useAccess(), 'workshop.planner.read')
  const windows = useMemo(() => buildLeavePlannerWindows(startOn, endOn, timezone), [startOn, endOn, timezone])
  const bookings = useWorkshopPlannerBookings(windows, enabled && allowed)
  const conflicts = useMemo(
    () => (bookings ? findPlannedOrderConflicts(bookings, employeeId, startOn, endOn, timezone) : []),
    [bookings, employeeId, startOn, endOn, timezone],
  )
  /** After booking: toast with the same planner link as the warning. */
  const notify = () => {
    const first = conflicts[0]
    if (!first) return
    toast.warning(
      t('leave.bookingSheet.plannedOrders.toast', { count: conflicts.length, orders: conflicts.map((c) => c.orderNumber).join(', ') }),
      { action: { label: t('leave.bookingSheet.plannedOrders.replan'), onClick: () => navigate(plannerLinkForDate(first.date)) } },
    )
  }
  return { conflicts, notify }
}
