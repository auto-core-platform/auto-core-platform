import { useTranslation } from 'react-i18next'

import type { LoanerBooking } from '@/api/loaner-vehicles'
import { formatDateTime } from '@/lib/format'

/** The real hand-over and return of a booking, next to the planned period (AUT-3984). */
export function LoanerActualTimes({ booking }: { booking: LoanerBooking }) {
  const { t } = useTranslation('workshop')
  if (!booking.handedOverAt) return null
  return (
    <p className='text-sm' data-testid='loaner-actual-times'>
      {t('loaner.actual.handedOver', { time: formatDateTime(booking.handedOverAt) })}
      {' · '}
      {booking.returnedAt
        ? t('loaner.actual.returned', { time: formatDateTime(booking.returnedAt) })
        : t('loaner.actual.stillOut')}
    </p>
  )
}
