import { useTranslation } from 'react-i18next'

import type { LoanerBooking, LoanerBookingListResponse } from '@/api/loaner-vehicles'
import { formatDateTime } from '@/lib/format'
import { LoanerBookingActionButtons, type LoanerBookingButtonProps } from '../use-loaner-page-actions'
import { LoanerTodayRow } from './LoanerTodayRow'
import { LoanerTodaySection } from './LoanerTodaySection'

/** Reservations whose planned pickup has passed: call, hand over, record a no-show or cancel. */
export function LoanerNotPickedUpCard({
  data,
  buttonProps,
}: {
  data?: LoanerBookingListResponse
  buttonProps: (booking: LoanerBooking) => LoanerBookingButtonProps
}) {
  const { t } = useTranslation('workshop')
  const bookings = data?.data ?? []
  if (bookings.length === 0) return null

  return (
    <LoanerTodaySection title={t('loaner.notPickedUpTitle')}>
      {bookings.map((booking) => (
        <LoanerTodayRow
          key={booking.id}
          testId='loaner-not-picked-up-row'
          booking={booking}
          due={<p>{t('loaner.notPickedUpDue', { date: formatDateTime(booking.plannedFrom) })}</p>}
          actions={<LoanerBookingActionButtons booking={booking} buttonProps={buttonProps(booking)} />}
        />
      ))}
    </LoanerTodaySection>
  )
}
