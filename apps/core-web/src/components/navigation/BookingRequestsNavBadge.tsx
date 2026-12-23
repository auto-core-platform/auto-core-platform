import { useTranslation } from 'react-i18next'
import { useAuthSession } from '@/api/auth-session'
import { useBookingRequestSummary } from '@/api/online-booking'
import { Badge } from '@/components/ui/badge'
import { isBookingRequestExpiringSoon } from '@/features/booking-requests/booking-request-urgency'

/** Open booking requests of the active site next to the menu entry (AUT-1885). Red when one expires soon, hidden at zero. */
export function BookingRequestsNavBadge() {
  const { t } = useTranslation('nav')
  // The count is per site; a session without one would only get a 422 (AUT-3224).
  const hasNoSite = useAuthSession().data?.activeSiteId === null
  const { data } = useBookingRequestSummary({ enabled: !hasNoSite })
  const count = data?.count ?? 0
  if (count === 0) return null
  const expiring = isBookingRequestExpiringSoon(data?.nextExpiresAt)
  return (
    <Badge
      variant={expiring ? 'destructive' : 'secondary'}
      className="ml-auto shrink-0 px-1.5 py-0 text-xs"
      aria-label={t(expiring ? 'aria.bookingRequestsOpenExpiring' : 'aria.bookingRequestsOpen', { count })}
      data-testid="booking-requests-open-count"
      data-expiring={expiring ? 'true' : 'false'}
    >
      {count}
    </Badge>
  )
}
