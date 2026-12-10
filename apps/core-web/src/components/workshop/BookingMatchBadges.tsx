import { useTranslation } from 'react-i18next'

import type { BookingRequestMatch } from '@/api/online-booking'
import { Badge } from '@/components/ui/badge'

/** Customer and vehicle match status of a request (AUT-1881); nothing while the preview is unknown. */
export function BookingMatchBadges({ match }: { match: BookingRequestMatch | undefined }) {
  const { t } = useTranslation('workshop')
  if (!match) return null
  return (
    <div className="flex flex-wrap gap-1.5" data-testid="booking-request-match-badges">
      <Badge variant={match.customerStatus === 'MATCHED' ? 'default' : 'secondary'}>
        {t(`bookingRequests.match.customer.${match.customerStatus}`)}
      </Badge>
      <Badge variant={match.vehicleStatus === 'KNOWN' ? 'default' : 'secondary'}>
        {t(`bookingRequests.match.vehicle.${match.vehicleStatus}`)}
      </Badge>
    </div>
  )
}
