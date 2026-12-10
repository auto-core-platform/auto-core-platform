import { useTranslation } from 'react-i18next'

import type { BookingRequestItem } from '@/api/online-booking'
import { Badge } from '@/components/ui/badge'

/** Customer and vehicle match status of a request (AUT-1881); nothing while the preview is unknown. */
export function BookingMatchBadges({
  customerStatus,
  vehicleStatus,
}: Pick<BookingRequestItem, 'customerStatus' | 'vehicleStatus'>) {
  const { t } = useTranslation('workshop')
  return (
    <div className="flex flex-wrap gap-1.5" data-testid="booking-request-match-badges">
      <Badge variant={customerStatus === 'MATCHED' ? 'default' : 'secondary'}>
        {t(`bookingRequests.match.customer.${customerStatus}`)}
      </Badge>
      <Badge variant={vehicleStatus === 'KNOWN' ? 'default' : 'secondary'}>
        {t(`bookingRequests.match.vehicle.${vehicleStatus}`)}
      </Badge>
    </div>
  )
}
