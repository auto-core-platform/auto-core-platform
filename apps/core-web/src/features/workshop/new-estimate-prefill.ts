import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { buildActionDialogHref } from '@/features/actions/use-action-dialog-param'

/** Context a "Neuer Kostenvoranschlag" entry hands to the dialog on `/workshop/estimates`. */
export type NewEstimatePrefill = { customerId?: string; vehicleId?: string }

// Not `customerId`: the estimate list uses that param for its own customer filter.
const CUSTOMER_PARAM = 'quoteCustomerId'
const VEHICLE_PARAM = 'quoteVehicleId'
export const NEW_ESTIMATE_PREFILL_PARAMS = [CUSTOMER_PARAM, VEHICLE_PARAM] as const

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function uuidParam(value: string | null): string | undefined {
  const trimmed = value?.trim() ?? ''
  return UUID_RE.test(trimmed) ? trimmed : undefined
}

export function buildNewEstimateHref(prefill: NewEstimatePrefill = {}): string {
  const params = new URLSearchParams()
  if (prefill.customerId) params.set(CUSTOMER_PARAM, prefill.customerId)
  if (prefill.vehicleId) params.set(VEHICLE_PARAM, prefill.vehicleId)
  return buildActionDialogHref(APP_ROUTE_PATHS.workshopEstimates, ENTITY_ACTION_IDS.estimateCreate, params.toString())
}

export function readNewEstimatePrefill(params: URLSearchParams): NewEstimatePrefill {
  return { customerId: uuidParam(params.get(CUSTOMER_PARAM)), vehicleId: uuidParam(params.get(VEHICLE_PARAM)) }
}

/** Search param that tells the order page which task's position search gets the cursor. */
export const FOCUS_TASK_PARAM = 'focusTask'

export function newEstimateOrderPath(orderId: string, taskId?: string, version?: number): string {
  const path = APP_ROUTE_PATHS.workshopOrderDetail.replace(':id', orderId)
  const query = taskId ? `?${FOCUS_TASK_PARAM}=${encodeURIComponent(taskId)}` : ''
  // Anchor of the estimate card version (see WorkshopEstimateCard): scrolls to and marks it.
  return `${path}${query}${version ? `#estimate-version-${version}` : ''}`
}
