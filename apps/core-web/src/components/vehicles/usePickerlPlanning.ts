import { useCallback, useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { canCreateWorkshopEntry } from '@/features/actions/action-role-predicates'
import { buildPickerlPlanHref, type PickerlPlanReturnState } from '@/features/workshop/planner/planner-pickerl-plan'
import type { PickerlDueRow } from './pickerl-due-columns'
import { canRecordVehicleInspection } from './vehicle-pickerl-permissions'

type OpenOrder = NonNullable<PickerlDueRow['openPickerlOrder']>

/** AUT-3662: "Termin planen" of the Pickerl due list and what follows the contact result "Termin vereinbart". */
export function usePickerlPlanning(showOrder: (order: OpenOrder) => void) {
  const { t } = useTranslation('vehicles')
  const navigate = useNavigate()
  const { pathname, search } = useLocation()
  const access = useAccess()
  const canPlan = canRecordVehicleInspection(access) && canCreateWorkshopEntry(access)

  /** Null when the row has nothing to plan: no right, hidden, or a §57a order is already open. */
  const getPlanHref = useCallback(
    (row: PickerlDueRow) => {
      if (!canPlan || row.hidden || row.openPickerlOrder) return null
      return buildPickerlPlanHref({ vehicleId: row.id, reason: t('pickerlDue.planReason'), returnTo: `${pathname}${search}` })
    },
    [canPlan, pathname, search, t],
  )

  /** "Termin vereinbart" books the appointment, or shows the order that is already open. */
  const onContactSaved = useCallback(
    (row: PickerlDueRow, outcome?: string) => {
      if (outcome !== 'APPOINTMENT_BOOKED') return
      if (row.openPickerlOrder) {
        showOrder(row.openPickerlOrder)
        return
      }
      const href = getPlanHref(row)
      if (href) navigate(href)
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
