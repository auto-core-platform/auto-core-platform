import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { getLoanerBookingCustomerLabel, type LoanerBooking, type LoanerVehicle } from '@/api/loaner-vehicles'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatDateTime } from '@/lib/format'
import { LoanerBookingNote } from '../LoanerBookingNote'
import { LoanerDailyRateField } from '../LoanerDailyRateField'
import { LoanerBookingActionButtons, type LoanerBookingButtonProps } from '../use-loaner-page-actions'

function BookingOrderLink({ booking }: { booking: LoanerBooking }) {
  const { t } = useTranslation('workshop')
  if (!booking.workshopOrderId) return null
  return (
    <p className='text-xs text-muted-foreground'>
      {t('loaner.workshopOrderLabel')}{' '}
      <Link
        className='inline-flex min-h-11 items-center font-medium text-primary underline-offset-2 hover:underline'
        to={`${APP_ROUTE_PATHS.workshopOrders}/${booking.workshopOrderId}`}
      >
        {booking.workshopOrder?.orderNumber ?? t('loaner.workshopOrderOpen')}
      </Link>
    </p>
  )
}

/** The timeline of the selected loaner vehicle: its bookings with order link, note and actions. */
export function LoanerVehicleBookingsCard({
  vehicle,
  vehicleLabel,
  bookings,
  bookAction,
  buttonProps,
}: {
  vehicle: LoanerVehicle
  vehicleLabel: string
  bookings: LoanerBooking[]
  bookAction: ReactNode
  buttonProps: (booking: LoanerBooking) => LoanerBookingButtonProps
}) {
  const { t } = useTranslation('workshop')
  return (
    <Card>
      <CardHeader className='flex flex-row flex-wrap items-center justify-between gap-3 space-y-0'>
        <div>
          <CardTitle>{t('loaner.bookingsTitle', { name: vehicle.displayName })}</CardTitle>
          <p className='text-sm text-muted-foreground'>{vehicleLabel}</p>
        </div>
        <LoanerDailyRateField vehicle={vehicle} />
        {bookAction}
      </CardHeader>
      <CardContent>
        {bookings.length === 0 ? (
          <Empty className='p-6 md:p-6'>
            <EmptyDescription>{t('loaner.noBookings')}</EmptyDescription>
          </Empty>
        ) : (
          <ol className='relative space-y-6 border-l border-border pl-6'>
            {bookings.map((booking) => (
              <li key={booking.id} className='relative'>
                <span className='absolute -left-[9px] top-1 h-4 w-4 rounded-full border-2 border-card bg-info ring-1 ring-info/30' />
                <div className='flex flex-col gap-2 rounded-lg border border-border bg-card p-4 sm:flex-row sm:items-start sm:justify-between'>
                  <div className='space-y-1'>
                    <div className='flex flex-wrap items-center gap-2'>
                      <StatusBadge status={booking.status} />
                      <span className='text-sm text-muted-foreground'>
                        {formatDateTime(booking.plannedFrom)} – {formatDateTime(booking.plannedTo)}
                      </span>
                    </div>
                    <p className='font-medium'>{getLoanerBookingCustomerLabel(booking)}</p>
                    <BookingOrderLink booking={booking} />
                    <LoanerBookingNote booking={booking} />
                  </div>
                  <div className='space-y-2'>
                    {vehicle.status === 'PREPARATION' && booking.status === 'RESERVED' ? (
                      <p className='max-w-xs text-sm text-muted-foreground' data-testid='loaner-handover-blocked'>
                        {t('loaner.handOverBlockedPreparation')}
                      </p>
                    ) : null}
                    <LoanerBookingActionButtons booking={booking} buttonProps={buttonProps(booking)} />
                  </div>
                </div>
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  )
}
