import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import {
  getLoanerBookingCustomerLabel,
  useLoanerBookingHistory,
  type LoanerBooking,
  type LoanerVehicle,
} from '@/api/loaner-vehicles'
import { LoadMoreButton } from '@/components/list/LoadMoreButton'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatDateTime } from '@/lib/format'
import { LoanerActualTimes } from '../LoanerActualTimes'
import { LoanerBookingNote } from '../LoanerBookingNote'
import { LoanerDailyRateField } from '../LoanerDailyRateField'
import { LoanerClaimDeadline } from '../LoanerPrintProtocol'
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

/** Current bookings first; "load older" switches to the vehicle's full history, a page at a time. */
function useVehicleTimeline(vehicleId: string, currentBookings: LoanerBooking[]) {
  const [historyRequested, setHistoryRequested] = useState(false)
  const history = useLoanerBookingHistory(vehicleId, { enabled: historyRequested })
  const historyBookings = history.data?.pages.flatMap((page) => page.data) ?? []
  const showHistory = historyRequested && historyBookings.length > 0
  return {
    bookings: showHistory ? historyBookings : currentBookings,
    canLoadMore: !historyRequested || Boolean(history.hasNextPage) || history.isError,
    loading: history.isFetching,
    failed: history.isError,
    loadMore: () => (historyRequested ? void history.fetchNextPage() : setHistoryRequested(true)),
  }
}

/** The timeline of the selected loaner vehicle: its bookings with order link, note and actions. */
export function LoanerVehicleBookingsCard({
  vehicle,
  vehicleLabel,
  bookings: currentBookings,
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
  const timeline = useVehicleTimeline(vehicle.id, currentBookings)
  const bookings = timeline.bookings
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
                        {t('loaner.actual.planned', {
                          from: formatDateTime(booking.plannedFrom),
                          to: formatDateTime(booking.plannedTo),
                        })}
                      </span>
                    </div>
                    <LoanerActualTimes booking={booking} />
                    <p className='font-medium'>{getLoanerBookingCustomerLabel(booking)}</p>
                    <BookingOrderLink booking={booking} />
                    <LoanerBookingNote booking={booking} />
                    <LoanerClaimDeadline booking={booking} />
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
        {timeline.failed ? (
          <p role='alert' className='mt-4 text-sm text-destructive'>
            {t('loaner.bookingHistoryFailed')}
          </p>
        ) : null}
        {timeline.canLoadMore ? (
          <div className='mt-4'>
            <LoadMoreButton isLoading={timeline.loading} onLoadMore={timeline.loadMore} />
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}
