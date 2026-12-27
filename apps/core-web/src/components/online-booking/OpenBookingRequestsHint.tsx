import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { useBookingRequests, type BookingRequestItem } from '@/api/online-booking'
import { useAuthSession } from '@/api/auth-session'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { Button } from '@/components/ui/button'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { bookingRequestActionId } from '@/features/actions/booking-request-actions'
import { buildActionDialogHref } from '@/features/actions/use-action-dialog-param'
import { isRequestFromCustomer, matchesBookingRequest, type BookingRequestMatcher, type BookingRequestPerson } from '@/lib/booking-request-match'
import { formatDateTime } from '@/lib/format'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

/** AUT-3638: names the requester when it is not the holder of the record. */
function OtherRequester({ request, holder }: { request: BookingRequestItem; holder: BookingRequestPerson | null | undefined }) {
  const { t } = useTranslation('workshop')
  if (holder === undefined || isRequestFromCustomer(request, holder)) return null
  return <span className="block">{t('bookingRequests.requestBy', { name: request.customerName })}</span>
}

type Props = {
  matcher: BookingRequestMatcher
  /** Vehicle record only; `null` when the vehicle has no holder. */
  holder?: BookingRequestPerson | null
}

/**
 * Open online request of this customer or vehicle with a link and accept/reject.
 * Renders nothing without the right, with online booking off, or without a matching request.
 */
export function OpenBookingRequestsHint({ matcher, holder }: Props) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const enabled = Boolean(useAuthSession().data?.onlineBookingEnabled)
  const canRead = enabled && can(access, 'online_booking.request.read')
  const requests = useBookingRequests({ enabled: canRead })
  if (!canRead) return null
  const open = (requests.data ?? []).filter((request) => matchesBookingRequest(request, matcher))
  if (open.length === 0) return null
  const canDecide = can(access, 'online_booking.request.decide')

  return (
    <section
      aria-label={t('bookingRequests.openHintLabel')}
      data-testid="open-booking-requests-hint"
      className="space-y-3 rounded-xl border border-primary/40 bg-primary/5 p-4"
    >
      {open.map((request) => (
        <div key={request.id} className="flex flex-wrap items-center gap-x-4 gap-y-2" data-testid="open-booking-request">
          <Link
            to={`${APP_ROUTE_PATHS.workshopBookingRequests}?q=${encodeURIComponent(request.plate)}`}
            className="min-h-11 min-w-0 flex-1 break-words py-2 text-sm font-medium underline-offset-2 hover:underline"
          >
            {t('bookingRequests.openHint', { date: formatDateTime(request.slotStartAt) })}
            <OtherRequester request={request} holder={holder} />
          </Link>
          {canDecide ? (
            <div className="flex flex-wrap gap-2">
              <Button asChild size="sm" className="min-h-11">
                <Link
                  to={buildActionDialogHref(
                    APP_ROUTE_PATHS.workshopBookingRequests,
                    bookingRequestActionId(ENTITY_ACTION_IDS.bookingRequestAccept, request.id),
                    new URLSearchParams({ q: request.plate }).toString(),
                  )}
                >
                  {t('bookingRequests.accept')}
                </Link>
              </Button>
              <Button asChild size="sm" variant="outline" className="min-h-11">
                <Link
                  to={buildActionDialogHref(
                    APP_ROUTE_PATHS.workshopBookingRequests,
                    bookingRequestActionId(ENTITY_ACTION_IDS.bookingRequestReject, request.id),
                    new URLSearchParams({ q: request.plate }).toString(),
                  )}
                >
                  {t('bookingRequests.reject')}
                </Link>
              </Button>
            </div>
          ) : null}
        </div>
      ))}
    </section>
  )
}
