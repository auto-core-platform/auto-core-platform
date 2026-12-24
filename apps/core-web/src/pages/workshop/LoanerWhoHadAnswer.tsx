import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { getLoanerBookingCustomerLabel, useLoanerBooking } from '@/api/loaner-vehicles'
import { loanerBookingProtocolPath } from '@/features/actions/loaner-actions'
import { LoanerActualTimes } from './LoanerActualTimes'
import { LoanerPrintCustomer } from './loaner-print-sections'

/** One hit: the customer with address (from the booking detail), the real times and the protocol. */
export function LoanerWhoHadAnswer({ bookingId }: { bookingId: string }) {
  const { t } = useTranslation('workshop')
  const { data: booking, isError } = useLoanerBooking(bookingId)

  if (isError) {
    return (
      <p role='alert' className='text-sm text-destructive'>
        {t('loaner.whoHad.failed')}
      </p>
    )
  }
  if (!booking) return <p className='text-sm text-muted-foreground'>{t('loaner.whoHad.loading')}</p>

  return (
    <article className='space-y-2 rounded-lg border border-border p-4' data-testid='loaner-who-had-answer'>
      <LoanerPrintCustomer booking={booking} name={getLoanerBookingCustomerLabel(booking)} />
      <LoanerActualTimes booking={booking} />
      <Link
        className='inline-flex min-h-11 items-center font-medium text-primary underline-offset-2 hover:underline print:hidden'
        to={loanerBookingProtocolPath(booking.id)}
      >
        {t('loaner.whoHad.protocol')}
      </Link>
    </article>
  )
}
