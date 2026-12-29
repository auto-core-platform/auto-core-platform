import { useTranslation } from 'react-i18next'

import type { LoanerBooking, LoanerBookingListResponse } from '@/api/loaner-vehicles'
import { formatDateTime } from '@/lib/format'
import type { LoanerBookingButtonProps } from '../use-loaner-page-actions'
import { formatOverdueDuration } from './loaner-overdue'
import { LoanerRowActions } from './LoanerRowActions'
import { LoanerTodayRow } from './LoanerTodayRow'
import { LoanerTodaySection } from './LoanerTodaySection'

/** Handed-over loaners past their planned return: who has which car, how to reach them, and the actions. */
export function LoanerOverdueCard({
  data,
  buttonProps,
  now = new Date(),
}: {
  data?: LoanerBookingListResponse
  buttonProps: (booking: LoanerBooking) => LoanerBookingButtonProps
  now?: Date
}) {
  const { t } = useTranslation('workshop')
  const bookings = data?.data ?? []
  if (bookings.length === 0) return null

  return (
    <LoanerTodaySection title={t('loaner.overdueTitle')} className='text-destructive'>
      {bookings.map((booking) => (
        <LoanerTodayRow
          key={booking.id}
          testId='loaner-overdue-row'
          booking={booking}
          due={
            <p className='text-destructive'>
              {formatOverdueDuration(t, booking.plannedTo, now)} ·{' '}
              {t('loaner.overdueDue', { date: formatDateTime(booking.plannedTo) })}
            </p>
          }
          actions={<LoanerRowActions booking={booking} buttonProps={buttonProps(booking)} steps={['contact', 'return', 'extend']} />}
        />
      ))}
    </LoanerTodaySection>
  )
}
