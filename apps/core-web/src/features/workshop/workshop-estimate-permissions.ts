import { can, type Access } from '@/access/access'

/**
 * Mirrors the backend rules for Kostenvoranschlag actions (the `workshop.estimate.*` permissions and
 * WORKSHOP_ESTIMATE_OPEN_ORDER_STATUSES). The backend stays authoritative; this only
 * decides which controls the advisor sees.
 */
export function canManageWorkshopEstimates(access: Access | null | undefined): boolean {
  return can(access, 'workshop.estimate.create')
}

/** Orders that can still take a new estimate or revision. COMPLETED and INVOICED are closed. */
export function isWorkshopEstimateOrderOpen(status: string | null | undefined): boolean {
  return status === 'SCHEDULED' || status === 'INTAKE' || status === 'IN_PROGRESS'
}
