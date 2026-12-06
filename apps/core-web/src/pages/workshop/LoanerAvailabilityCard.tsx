import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formatDateTime } from '@/lib/format'
import {
  getLoanerBookingCustomerLabel,
  useLoanerAvailability,
  useLoanerBookings,
} from '@/api/loaner-vehicles'
import { useAccess } from '@/access/use-access'
import { canOpenBackOfficeDetail } from '@/features/actions/action-role-predicates'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { findBlockingBooking, loanerQuickRange, type LoanerQuickRange } from './loaner-availability'

type LoanerAvailabilityCardProps = {
  onBook: (vehicleId: string, range: { from: string; to: string }) => void
}

export function LoanerAvailabilityCard({ onBook }: LoanerAvailabilityCardProps) {
  const { t } = useTranslation('workshop')
  const canBook = canOpenBackOfficeDetail(useAccess())
  const bookings = useLoanerBookings().data?.data ?? []
  const [range, setRange] = useState(() => loanerQuickRange('tomorrow'))
  const fromDate = new Date(range.from)
  const toDate = new Date(range.to)
  const rangeValid =
    !Number.isNaN(fromDate.getTime()) && !Number.isNaN(toDate.getTime()) && fromDate < toDate

  const { data, isLoading, isError } = useLoanerAvailability(
    rangeValid ? fromDate.toISOString() : '',
    rangeValid ? toDate.toISOString() : '',
    { enabled: rangeValid },
  )

  const asOf = data?.asOf ? new Date(data.asOf) : new Date()
  const window = {
    from: data?.from ? new Date(data.from) : fromDate,
    to: data?.to ? new Date(data.to) : toDate,
  }
  const rows = (data?.data ?? []).map((item) => ({
    item,
    blocker: item.available
      ? undefined
      : findBlockingBooking(bookings, item.vehicle.id, window, asOf),
  }))

  function quickPick(kind: LoanerQuickRange) {
    setRange(loanerQuickRange(kind))
  }

  return (
    <Card>
      <CardHeader className='space-y-3'>
        <CardTitle>{t('loaner.availability.title')}</CardTitle>
        <div className='flex flex-wrap items-end gap-3'>
          <div className='space-y-1'>
            <Label htmlFor='availability-from'>{t('loaner.plannedFrom')}</Label>
            <Input
              id='availability-from'
              type='datetime-local'
              value={range.from}
              onChange={(event) => setRange((current) => ({ ...current, from: event.target.value }))}
            />
          </div>
          <div className='space-y-1'>
            <Label htmlFor='availability-to'>{t('loaner.plannedTo')}</Label>
            <Input
              id='availability-to'
              type='datetime-local'
              value={range.to}
              onChange={(event) => setRange((current) => ({ ...current, to: event.target.value }))}
            />
          </div>
          <div className='flex gap-2'>
            <Button type='button' variant='outline' onClick={() => quickPick('today')}>
              {t('loaner.availability.today')}
            </Button>
            <Button type='button' variant='outline' onClick={() => quickPick('tomorrow')}>
              {t('loaner.availability.tomorrow')}
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {!rangeValid ? (
          <Empty className='p-6 md:p-6'>
            <EmptyDescription>{t('loaner.availability.invalidRange')}</EmptyDescription>
          </Empty>
        ) : isError ? (
          <Empty className='p-6 md:p-6' role='alert'>
            <EmptyDescription>{t('loaner.availability.loadFailed')}</EmptyDescription>
          </Empty>
        ) : isLoading ? (
          <p className='text-sm text-muted-foreground'>{t('loaner.availability.loading')}</p>
        ) : rows.length === 0 ? (
          <Empty className='p-6 md:p-6'>
            <EmptyDescription>{t('loaner.availability.empty')}</EmptyDescription>
          </Empty>
        ) : (
          <ul className='space-y-2' aria-label={t('loaner.availability.title')}>
            {rows.map(({ item, blocker }) => (
              <li
                key={item.vehicle.id}
                data-testid={`availability-row-${item.vehicle.id}`}
                className='flex flex-col gap-2 rounded-md border border-border px-3 py-2 sm:flex-row sm:items-center sm:justify-between'
              >
                <div className='min-w-0'>
                  <p className='font-medium'>{item.vehicle.displayName}</p>
                  <p className='text-sm text-muted-foreground'>
                    {item.available
                      ? t('loaner.availability.free')
                      : blocker
                        ? t('loaner.availability.busyBy', {
                            customer: getLoanerBookingCustomerLabel(blocker),
                            date: formatDateTime(blocker.plannedTo),
                          })
                        : item.vehicle.status === 'MAINTENANCE'
                          ? t('loaner.availability.maintenance')
                          : t('loaner.availability.busy')}
                  </p>
                </div>
                {item.available ? (
                  canBook ? (
                  <Button
                    type='button'
                    onClick={() => onBook(item.vehicle.id, range)}
                    aria-label={t('loaner.availability.bookAria', { name: item.vehicle.displayName })}
                  >
                    {t('loaner.availability.book')}
                  </Button>
                  ) : null
                ) : (
                  <Badge variant='secondary'>{t('loaner.availability.busyBadge')}</Badge>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
