import { PLANNER_CREATE_DIALOG_ACTION_IDS } from '@/components/global-search/global-search-quick-actions-data'
import { buildActionDialogHref } from '@/features/actions/use-action-dialog-param'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { safeReturnPath } from '@/lib/safe-return-path'

/** AUT-3662: a §57a appointment planned from a list; after booking the planner goes back to `returnTo`. */
export type PickerlPlan = { returnTo?: string }

/** Router state of the way back: the list brings this vehicle's row into view again. */
export type PickerlPlanReturnState = { focusVehicleId: string }

export function buildPickerlPlanHref({ vehicleId, reason, returnTo, orderId, plain }: {
  /** A normal appointment without a §57a task: German HU/AU (AUT-4309). */
  plain?: boolean
  vehicleId: string
  reason: string
  returnTo: string
  /** An open §57a order without an appointment: the sheet plans it instead of creating one. */
  orderId?: string
}): string {
  return buildActionDialogHref(
    APP_ROUTE_PATHS.workshopPlanner,
    PLANNER_CREATE_DIALOG_ACTION_IDS[0],
    new URLSearchParams({ vehicleId, reason, ...(!plain && { appointment: 'pickerl', returnTo, ...(orderId && { orderId }) }) }).toString(),
  )
}

export function parsePickerlPlanParams(params: URLSearchParams): { pickerlPlan?: PickerlPlan } {
  if (params.get('appointment') !== 'pickerl') return {}
  return { pickerlPlan: { returnTo: safeReturnPath(params.get('returnTo')) } }
}
