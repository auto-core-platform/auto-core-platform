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
import type { LoanerAvailabilityResponse, LoanerBooking } from '@/api/loaner-vehicles'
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

type AvailabilityItem = LoanerAvailabilityResponse['data'][number]

function useAvailabilityStatusText() {
  const { t } = useTranslation('workshop')
  return (item: AvailabilityItem, blocker: LoanerBooking | undefined) => {
    if (item.available) return t('loaner.availability.free')
    if (blocker) {
      return t('loaner.availability.busyBy', {
        customer: getLoanerBookingCustomerLabel(blocker),
        date: formatDateTime(blocker.plannedTo),
      })
    }
    if (item.vehicle.status === 'MAINTENANCE') return t('loaner.availability.maintenance')
    return t('loaner.availability.busy')
  }
}

function AvailabilityRow({
  item,
  blocker,
  canBook,
  onBook,
}: {
  item: AvailabilityItem
  blocker: LoanerBooking | undefined
  canBook: boolean
  onBook: () => void
}) {
  const { t } = useTranslation('workshop')
  const statusText = useAvailabilityStatusText()
  const action = item.available ? (
    canBook ? (
      <Button
        type='button'
        onClick={onBook}
        aria-label={t('loaner.availability.bookAria', { name: item.vehicle.displayName })}
      >
        {t('loaner.availability.book')}
      </Button>
    ) : null
  ) : (
    <Badge variant='secondary'>{t('loaner.availability.busyBadge')}</Badge>
  )
  return (
    <li
      data-testid={`availability-row-${item.vehicle.id}`}
      className='flex flex-col gap-2 rounded-md border border-border px-3 py-2 sm:flex-row sm:items-center sm:justify-between'
    >
      <div className='min-w-0'>
        <p className='font-medium'>{item.vehicle.displayName}</p>
        <p className='text-sm text-muted-foreground'>{statusText(item, blocker)}</p>
      </div>
      {action}
    </li>
  )
}

function AvailabilityMessage({ text, alert }: { text: string; alert?: boolean }) {
  return (
    <Empty className='p-6 md:p-6' role={alert ? 'alert' : undefined}>
      <EmptyDescription>{text}</EmptyDescription>
    </Empty>
  )
}

function AvailabilityList({
  data,
  isLoading,
  isError,
  rangeValid,
  range,
  from,
  to,
  onBook,
}: {
  data: LoanerAvailabilityResponse | undefined
  isLoading: boolean
  isError: boolean
  rangeValid: boolean
  range: { from: string; to: string }
  from: Date
  to: Date
  onBook: LoanerAvailabilityCardProps['onBook']
}) {
  const { t } = useTranslation('workshop')
  const canBook = canOpenBackOfficeDetail(useAccess())
  const bookings = useLoanerBookings().data?.data ?? []

  if (!rangeValid) return <AvailabilityMessage text={t('loaner.availability.invalidRange')} />
  if (isError) return <AvailabilityMessage text={t('loaner.availability.loadFailed')} alert />
  if (isLoading) return <p className='text-sm text-muted-foreground'>{t('loaner.availability.loading')}</p>
  const items = data?.data ?? []
  if (items.length === 0) return <AvailabilityMessage text={t('loaner.availability.empty')} />

  const asOf = data?.asOf ? new Date(data.asOf) : new Date()
  const window = {
    from: data?.from ? new Date(data.from) : from,
    to: data?.to ? new Date(data.to) : to,
  }
  return (
    <ul className='space-y-2' aria-label={t('loaner.availability.title')}>
      {items.map((item) => (
        <AvailabilityRow
          key={item.vehicle.id}
          item={item}
          blocker={
            item.available ? undefined : findBlockingBooking(bookings, item.vehicle.id, window, asOf)
          }
          canBook={canBook}
          onBook={() => onBook(item.vehicle.id, range)}
        />
      ))}
    </ul>
  )
}

function QuickRangeButton({
  kind,
  label,
  onPick,
}: {
  kind: LoanerQuickRange
  label: string
  onPick: (range: { from: string; to: string }) => void
}) {
  return (
    <Button type='button' variant='outline' onClick={() => onPick(loanerQuickRange(kind))}>
      {label}
    </Button>
  )
}

export function LoanerAvailabilityCard({ onBook }: LoanerAvailabilityCardProps) {
  const { t } = useTranslation('workshop')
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
            <QuickRangeButton kind='today' label={t('loaner.availability.today')} onPick={setRange} />
            <QuickRangeButton kind='tomorrow' label={t('loaner.availability.tomorrow')} onPick={setRange} />
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <AvailabilityList
          data={data}
          isLoading={isLoading}
          isError={isError}
          rangeValid={rangeValid}
          range={range}
          from={fromDate}
          to={toDate}
          onBook={onBook}
        />
      </CardContent>
    </Card>
  )
}
