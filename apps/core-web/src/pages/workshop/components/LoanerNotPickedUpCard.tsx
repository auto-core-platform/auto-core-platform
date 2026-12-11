import { useTranslation } from 'react-i18next'

import { getLoanerBookingCustomerLabel, type LoanerBooking, type LoanerBookingListResponse } from '@/api/loaner-vehicles'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { formatDateTime } from '@/lib/format'
import { LoanerBookingNote } from '../LoanerBookingNote'
import { LoanerBookingActionButtons, type LoanerBookingButtonProps } from '../use-loaner-page-actions'

/** Reservations whose planned pickup has passed: hand over, record a no-show or cancel. */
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
    <Card>
      <CardHeader>
        <CardTitle>{t('loaner.notPickedUpTitle')}</CardTitle>
      </CardHeader>
      <CardContent className='space-y-2'>
        {bookings.map((booking) => (
          <div
            key={booking.id}
            className='flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card px-3 py-2 text-base md:text-sm'
          >
            <div className='min-w-0 space-y-1'>
              <span>
                {t('loaner.notPickedUpSince', {
                  customer: getLoanerBookingCustomerLabel(booking),
                  date: formatDateTime(booking.plannedFrom),
                })}
              </span>
              <LoanerBookingNote booking={booking} />
            </div>
            <LoanerBookingActionButtons booking={booking} buttonProps={buttonProps(booking)} />
          </div>
        ))}
      </CardContent>
    </Card>
  )
}
