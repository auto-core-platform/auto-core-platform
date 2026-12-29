import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { getLoanerBookingCustomerLabel, type LoanerBooking } from '@/api/loaner-vehicles'
import { CustomerNameLink } from '@/components/customers/customer-contact-cells'
import { formatDateTime } from '@/lib/format'
import { LoanerBookingNote } from '../LoanerBookingNote'
import { getLoanerVehicleLabel } from './loaner-overdue'

const LINK_CLASS = 'inline-flex min-h-11 items-center text-primary underline-offset-4 hover:underline md:min-h-0'

/** One thing to do: which car (plate and model), who has it and how to reach them, when, and the next steps. */
export function LoanerTodayRow({
  booking,
  due,
  actions,
  testId,
}: {
  booking: LoanerBooking
  due: ReactNode
  actions: ReactNode
  testId: string
}) {
  const { t } = useTranslation('workshop')
  const phone = booking.customer?.phone?.trim()
  const contact = booking.contact
  return (
    <div
      data-testid={testId}
      className='flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card px-3 py-2 text-base md:text-sm'
    >
      <div className='min-w-0'>
        <p className='font-medium'>{getLoanerVehicleLabel(booking)}</p>
        <p>
          <CustomerNameLink customerId={booking.customerId ?? null} name={getLoanerBookingCustomerLabel(booking)} />
          {' · '}
          {phone ? (
            <a href={`tel:${phone}`} className={LINK_CLASS} aria-label={t('loaner.overdueCall', { phone })}>
              {phone}
            </a>
          ) : (
            <span className='text-muted-foreground'>{t('loaner.overdueNoPhone')}</span>
          )}
        </p>
        {due}
        {contact ? (
          <p className='break-words font-medium' data-testid={`loaner-contact-${booking.id}`}>
            {t('loaner.contact.done', { date: formatDateTime(contact.at), by: contact.by ?? '–' })}
            {contact.note ? `: ${contact.note}` : null}
          </p>
        ) : null}
        <LoanerBookingNote booking={booking} />
        {booking.workshopOrderId ? (
          <Link to={`/workshop/orders/${booking.workshopOrderId}`} className={LINK_CLASS}>
            {t('loaner.overdueOrderLink')}
          </Link>
        ) : null}
      </div>
      <div className='flex flex-wrap gap-2'>{actions}</div>
    </div>
  )
}
