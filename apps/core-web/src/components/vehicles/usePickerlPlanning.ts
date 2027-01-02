import { useCallback, useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useInspectionTranslation } from '@/lib/i18n/inspection-wording'
import { useAccess } from '@/access/use-access'
import { canCreateWorkshopEntry } from '@/features/actions/action-role-predicates'
import { buildPickerlPlanHref, type PickerlPlanReturnState } from '@/features/workshop/planner/planner-pickerl-plan'
import type { PickerlDueRow } from './pickerl-due-columns'
import { canRecordVehicleInspection } from './vehicle-pickerl-permissions'

type OpenOrder = NonNullable<PickerlDueRow['openPickerlOrder']>

/** An open order without a planned start still needs one; another site's order is planned from that site. */
function needsAppointment(order: OpenOrder) {
  return !order.scheduled_start_at && order.is_active_site !== false
}

/** AUT-3662: "Termin planen" of the Pickerl due list and what follows the contact result "Termin vereinbart". */
export function usePickerlPlanning(showOrder: (order: OpenOrder) => void) {
  const { t } = useInspectionTranslation('vehicles')
  const navigate = useNavigate()
  const { pathname, search } = useLocation()
  const access = useAccess()
  const canPlan = canRecordVehicleInspection(access) && canCreateWorkshopEntry(access)

  /** Null when there is nothing to plan: no right, hidden, or the open §57a order already has its appointment. */
  const getPlanHref = useCallback(
    (row: PickerlDueRow) => {
      const open = row.openPickerlOrder
      if (!canPlan || row.hidden || (open && !needsAppointment(open))) return null
      const returnTo = `${pathname}${search}`
      return buildPickerlPlanHref({ vehicleId: row.id, reason: t('pickerlDue.planReason'), returnTo, orderId: open?.id, plain: row.huAu })
    },
    [canPlan, pathname, search, t],
  )

  /** "Termin vereinbart" leads to the planner; where nothing is to plan, the open order is shown. */
  const onContactSaved = useCallback(
    (row: PickerlDueRow, outcome?: string) => {
      if (outcome !== 'APPOINTMENT_BOOKED') return
      const href = getPlanHref(row)
      if (href) navigate(href)
      else if (row.openPickerlOrder) showOrder(row.openPickerlOrder)
    },
    [getPlanHref, navigate, showOrder],
  )

  return { getPlanHref, onContactSaved }
}

/** Back from the planner: once the rows are there, scroll to the row the appointment was planned for. */
export function useFocusReturnedRow(ready: boolean) {
  const { pathname, search, state } = useLocation()
  const navigate = useNavigate()
  const vehicleId = (state as PickerlPlanReturnState | null)?.focusVehicleId

  useEffect(() => {
    if (!ready || !vehicleId) return
    const rows = document.querySelectorAll<HTMLElement>(`[data-pickerl-row="${CSS.escape(vehicleId)}"]`)
    rows.forEach((row) => row.scrollIntoView?.({ block: 'center' }))
    // Once only: a reload or a later filter change must not jump again.
    navigate(`${pathname}${search}`, { replace: true, state: null })
  }, [ready, vehicleId, pathname, search, navigate])
}
