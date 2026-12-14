import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { DataTableRowContextAction } from '@/components/data-table/data-table-context-menu'
import { useAccess } from '@/access/use-access'
import { canCreateWorkshopEntry } from '@/features/actions/action-role-predicates'
import { buildActionDialogHref } from '@/features/actions/use-action-dialog-param'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { PLANNER_CREATE_DIALOG_ACTION_IDS } from '@/components/global-search/global-search-quick-actions-data'

/** What the shared due-date row actions need to know about one row. */
export type DueActionTarget = {
  vehicleId: string
  customerId: string | null
  phone: string
  phoneConsentAllowed: boolean
}

/** Planner link with vehicle and reason prefilled; the sheet loads the holder from the vehicle. */
export function buildDueAppointmentHref(vehicleId: string, reason: string): string {
  return buildActionDialogHref(
    APP_ROUTE_PATHS.workshopPlanner,
    PLANNER_CREATE_DIALOG_ACTION_IDS[0],
    new URLSearchParams({ vehicleId, reason }).toString(),
  )
}

/** "Termin planen", "Anrufen" (phone with consent only) and "Kunde öffnen" of a due-date list row. */
export function useDueRowActions<TRow extends DueActionTarget>(
  getReason: (row: TRow) => string,
): (row: TRow) => DataTableRowContextAction<TRow>[] {
  const { t } = useTranslation('vehicles')
  const navigate = useNavigate()
  const canPlan = canCreateWorkshopEntry(useAccess())
  return useMemo(
    () => (row) => {
      const actions: DataTableRowContextAction<TRow>[] = []
      if (canPlan) {
        actions.push({
          id: 'due.planAppointment',
          label: t('dueRowActions.plan'),
          onClick: () => navigate(buildDueAppointmentHref(row.vehicleId, getReason(row))),
        })
      }
      if (row.phone && row.phoneConsentAllowed) {
        actions.push({
          id: 'due.call',
          label: t('dueRowActions.call'),
          onClick: () => {
            window.location.href = `tel:${row.phone}`
          },
        })
      }
      if (row.customerId) {
        actions.push({
          id: 'due.openCustomer',
          label: t('dueRowActions.openCustomer'),
          onClick: () => navigate(`/customers/${row.customerId}`),
        })
      }
      return actions
    },
    [t, navigate, canPlan, getReason],
  )
}
