import { useTranslation } from 'react-i18next'

import type { LoanerBooking, LoanerBookingListResponse } from '@/api/loaner-vehicles'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { formatDateTime } from '@/lib/format'
import type { LoanerBookingButtonProps } from '../use-loaner-page-actions'
import { LoanerNotPickedUpCard } from './LoanerNotPickedUpCard'
import { LoanerOverdueCard } from './LoanerOverdueCard'
import { LoanerRowActions } from './LoanerRowActions'
import { LoanerTodayRow } from './LoanerTodayRow'
import { LoanerTodaySection } from './LoanerTodaySection'
import { selectDueToday } from './loaner-today'

type ListState = { data?: LoanerBookingListResponse; isError: boolean; isPending: boolean }

/** "Heute zu tun" at the top of the page: overdue, not picked up, due back today, to hand out today. */
export function LoanerTodayCard({
  overdue,
  notPickedUp,
  current,
  buttonProps,
  now = new Date(),
}: {
  overdue: ListState
  notPickedUp: ListState
  /** Reserved and handed-over bookings; today's are picked from them. */
  current: ListState
  buttonProps: (booking: LoanerBooking) => LoanerBookingButtonProps
  now?: Date
}) {
  const { t } = useTranslation('workshop')
  const lists = [overdue, notPickedUp, current]
  const failed = lists.some((list) => list.isError)
  const { returns, handOuts } = selectDueToday(current.data?.data ?? [], [overdue.data, notPickedUp.data], now)
  const count =
    (overdue.data?.data.length ?? 0) + (notPickedUp.data?.data.length ?? 0) + returns.length + handOuts.length
  if (count === 0 && !failed && lists.some((list) => list.isPending)) return null

  return (
    <Card data-testid='loaner-today'>
      <CardHeader className='max-sm:p-4 max-sm:pb-2'>
        <CardTitle>{t('loaner.today.title')}</CardTitle>
      </CardHeader>
      <CardContent className='space-y-4 max-sm:px-4 max-sm:pb-4'>
        {failed ? (
          <p role='alert' className='text-destructive'>
            {t('loaner.today.loadFailed')}
          </p>
        ) : null}
        {count === 0 && !failed ? <p className='text-muted-foreground'>{t('loaner.today.empty')}</p> : null}
        <LoanerOverdueCard data={overdue.data} buttonProps={buttonProps} now={now} />
        <LoanerNotPickedUpCard data={notPickedUp.data} buttonProps={buttonProps} />
        {returns.length > 0 ? (
          <LoanerTodaySection title={t('loaner.today.returns')}>
            {returns.map((booking) => (
              <LoanerTodayRow
                key={booking.id}
                testId='loaner-return-today-row'
                booking={booking}
                due={<p>{t('loaner.today.returnDue', { date: formatDateTime(booking.plannedTo) })}</p>}
                actions={<LoanerRowActions booking={booking} buttonProps={buttonProps(booking)} steps={['return', 'extend', 'contact']} />}
              />
            ))}
          </LoanerTodaySection>
        ) : null}
        {handOuts.length > 0 ? (
          <LoanerTodaySection title={t('loaner.today.handOuts')}>
            {handOuts.map((booking) => (
              <LoanerTodayRow
                key={booking.id}
                testId='loaner-hand-out-today-row'
                booking={booking}
                due={<p>{t('loaner.today.handOutDue', { date: formatDateTime(booking.plannedFrom) })}</p>}
                actions={<LoanerRowActions booking={booking} buttonProps={buttonProps(booking)} steps={['handOver', 'contact']} />}
              />
            ))}
          </LoanerTodaySection>
        ) : null}
      </CardContent>
    </Card>
  )
}
