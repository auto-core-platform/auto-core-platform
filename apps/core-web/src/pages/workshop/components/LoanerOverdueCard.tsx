import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { getLoanerBookingCustomerLabel, type LoanerBooking, type LoanerBookingListResponse } from '@/api/loaner-vehicles'
import { CustomerNameLink } from '@/components/customers/customer-contact-cells'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { formatDateTime } from '@/lib/format'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { loanerBookingActionId } from '@/features/actions/loaner-actions'
import type { LoanerBookingButtonProps } from '../use-loaner-page-actions'
import { getLoanerVehicleLabel, getOverdueDuration } from './loaner-overdue'

const LINK_CLASS = 'inline-flex min-h-11 items-center text-primary underline-offset-4 hover:underline md:min-h-0'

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
    <Card className='border-destructive/30 bg-destructive/5'>
      <CardHeader>
        <CardTitle className='text-destructive'>{t('loaner.overdueTitle')}</CardTitle>
      </CardHeader>
      <CardContent className='space-y-2'>
        {bookings.map((booking) => {
          const duration = getOverdueDuration(booking.plannedTo, now)
          const phone = booking.customer?.phone?.trim()
          const note = booking.notes?.trim()
          return (
            <div
              key={booking.id}
              data-testid='loaner-overdue-row'
              className='flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/20 bg-card px-3 py-2 text-base md:text-sm'
            >
              <div className='min-w-0 space-y-0.5'>
                <p className='font-medium'>{getLoanerVehicleLabel(booking)}</p>
                <p>
                  <CustomerNameLink customerId={booking.customerId} name={getLoanerBookingCustomerLabel(booking)} />
                  {' · '}
                  {phone ? (
                    <a href={`tel:${phone}`} className={LINK_CLASS} aria-label={t('loaner.overdueCall', { phone })}>
                      {phone}
                    </a>
                  ) : (
                    <span className='text-muted-foreground'>{t('loaner.overdueNoPhone')}</span>
                  )}
                </p>
                <p className='text-destructive'>
                  {t(`loaner.overdueFor_${duration.unit}`, { count: duration.count })} ·{' '}
                  {t('loaner.overdueDue', { date: formatDateTime(booking.plannedTo) })}
                </p>
                {note ? <p className='text-muted-foreground'>{t('loaner.overdueNote', { note })}</p> : null}
                {booking.workshopOrderId ? (
                  <Link to={`/workshop/orders/${booking.workshopOrderId}`} className={LINK_CLASS}>
                    {t('loaner.overdueOrderLink')}
                  </Link>
                ) : null}
              </div>
              <div className='flex flex-wrap gap-2'>
                <RegistryActionByIdButton
                  {...buttonProps(booking)}
                  actionId={loanerBookingActionId(ENTITY_ACTION_IDS.loanerBookingExtend, booking.id)}
                  variant='outline'
                  label={t('loaner.extend')}
                />
                <RegistryActionByIdButton
                  {...buttonProps(booking)}
                  actionId={loanerBookingActionId(ENTITY_ACTION_IDS.loanerBookingReturn, booking.id)}
                  variant='outline'
                  label={t('loaner.return')}
                />
              </div>
            </div>
          )
        })}
      </CardContent>
    </Card>
  )
}
