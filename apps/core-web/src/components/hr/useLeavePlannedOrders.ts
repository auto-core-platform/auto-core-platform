import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useLeavePlannedOrderList } from '@/api/hr'
import { isLeaveRange, plannerLinkForDate, toPlannedOrderConflicts, type PlannedOrderConflict } from './leave-planned-orders'

export type LeavePlannedOrdersState = {
  conflicts: PlannedOrderConflict[]
  isError: boolean
  /** The planner shows the active site only, and only to roles that may read it. */
  plannerLink: (conflict: PlannedOrderConflict) => string | null
}

/** Open planned orders of the employee that overlap the leave range; a mechanic gets the own ones. */
export function useLeavePlannedOrders(
  employeeId: string,
  startOn: string,
  endOn: string,
  timezone: string,
  enabled: boolean,
): LeavePlannedOrdersState & { notify: () => void } {
  const { t } = useTranslation('hr')
  const navigate = useNavigate()
  const access = useAccess()
  const isManager = can(access, 'hr.leave.create')
  const canReplan = can(access, 'workshop.planner.read')
  const active = enabled && isLeaveRange(startOn, endOn)
  const query = useLeavePlannedOrderList({ employeeId: isManager ? employeeId : undefined, startOn, endOn }, active)
  const conflicts = useMemo(
    () => (active && query.data ? toPlannedOrderConflicts(query.data.orders, timezone) : []),
    [active, query.data, timezone],
  )
  const plannerLink = (conflict: PlannedOrderConflict) =>
    canReplan && !conflict.otherSiteName ? plannerLinkForDate(conflict.date) : null

  /** After booking: toast with the same planner link as the warning. */
  const notify = () => {
    if (conflicts.length === 0) return
    const link = conflicts.map(plannerLink).find((candidate) => candidate !== null)
    const orders = conflicts.map((c) => c.orderNumber).join(', ')
    toast.warning(
      t(isManager ? 'leave.bookingSheet.plannedOrders.toast' : 'leave.bookingSheet.plannedOrders.toastOwn', { count: conflicts.length, orders }),
      link ? { action: { label: t('leave.bookingSheet.plannedOrders.replan'), onClick: () => navigate(link) } } : undefined,
    )
  }
  return { conflicts, isError: active && query.isError, plannerLink, notify }
}
