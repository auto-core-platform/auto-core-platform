import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { bookingRequestActionId } from '@/features/actions/booking-request-actions'
import { buildActionDialogHref } from '@/features/actions/use-action-dialog-param'
import { getErrorBody, getErrorCode } from '@/lib/error-utils'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

const BAY_HELD_BY_ONLINE_REQUEST = 'WORKSHOP_BAY_HELD_BY_ONLINE_REQUEST'

/** Booking requests page with the accept dialog of one request open (AUT-1895). */
export function onlineRequestHref(requestId: string): string {
  return buildActionDialogHref(
    APP_ROUTE_PATHS.workshopBookingRequests,
    bookingRequestActionId(ENTITY_ACTION_IDS.bookingRequestAccept, requestId),
  )
}

/** The online request that holds the bay when a scheduling call failed with that 409, else null. */
export function heldByOnlineRequestId(error: unknown): string | null {
  if (getErrorCode(error) !== BAY_HELD_BY_ONLINE_REQUEST) return null
  const id = getErrorBody(error)?.bookingRequestId
  return typeof id === 'string' && id.length > 0 ? id : null
}
