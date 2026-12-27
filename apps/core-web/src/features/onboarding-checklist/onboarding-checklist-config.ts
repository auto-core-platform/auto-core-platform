import type { TenantSetupStatus, TenantSetupStepId } from '@/api/tenant-setup'
import { getAccountingProfileEditPath } from '@/components/settings/legal-entity-sections'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

/** Order of the list everywhere it is shown: platform, settings and dashboard. */
export const SETUP_STEP_IDS: ReadonlyArray<TenantSetupStepId> = [
  'company',
  'site',
  'team',
  'workstations',
  'accounting',
  'firstOrder',
  'firstInvoice',
]

/** The place where the open step is finished. */
export function getSetupStepPath(id: TenantSetupStepId, status: TenantSetupStatus): string {
  switch (id) {
    case 'company': {
      const entityId = status.incompleteLegalEntityIds[0]
      const base = `${APP_ROUTE_PATHS.settings}/legal-entities`
      return entityId ? `${base}?entity=${encodeURIComponent(entityId)}` : base
    }
    case 'site':
    case 'team':
      return `${APP_ROUTE_PATHS.settings}/sites`
    case 'workstations':
      return `${APP_ROUTE_PATHS.settings}/bays`
    case 'accounting': {
      const entityId = status.unmappedLegalEntityIds[0]
      return entityId
        ? getAccountingProfileEditPath(entityId)
        : `${APP_ROUTE_PATHS.settings}/finance?subtab=accounting-export`
    }
    case 'firstOrder':
      return APP_ROUTE_PATHS.workshopOrders
    case 'firstInvoice':
      return APP_ROUTE_PATHS.salesInvoiceNew
  }
}

/** "13 %, 10 %" for the hint under an open accounting step; empty when nothing is missing. */
export function formatMissingRates(rates: readonly string[]): string {
  return rates.map((rate) => `${Number(rate)} %`).join(', ')
}
