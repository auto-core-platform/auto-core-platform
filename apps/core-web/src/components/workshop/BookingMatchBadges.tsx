import { useTranslation } from 'react-i18next'

import type { BookingRequestItem } from '@/api/online-booking'
import { Badge } from '@/components/ui/badge'

/** Customer and vehicle match status of a request (AUT-1881) and who holds the plate (AUT-3780). */
export function BookingMatchBadges({
  customerStatus,
  vehicleStatus,
  plate,
  plateHolderName,
}: Pick<BookingRequestItem, 'customerStatus' | 'vehicleStatus' | 'plate' | 'plateHolderName'>) {
  const { t } = useTranslation('workshop')
  return (
    <div className="flex flex-wrap gap-1.5" data-testid="booking-request-match-badges">
      <Badge variant={customerStatus === 'MATCHED' ? 'default' : 'secondary'}>
        {t(`bookingRequests.match.customer.${customerStatus}`)}
      </Badge>
      <Badge variant={vehicleStatus === 'KNOWN' ? 'default' : 'secondary'}>
        {t(`bookingRequests.match.vehicle.${vehicleStatus}`)}
      </Badge>
      {plateHolderName ? (
        <p className="w-full break-words text-sm text-muted-foreground">
          {t('bookingRequests.plateHolder', { plate, owner: plateHolderName })}
        </p>
      ) : null}
    </div>
  )
}
