import { useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { formatDateTime } from '@/lib/format'
import {
  getLoanerBookingCustomerLabel,
  useLoanerAvailability,
  useLoanerBookings,
} from '@/api/loaner-vehicles'
import { useAccess } from '@/access/use-access'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { createLoanerFleetActions, type LoanerActionContext } from '@/features/actions/loaner-actions'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useNavigate } from 'react-router-dom'
import type { LoanerAvailabilityResponse, LoanerBooking } from '@/api/loaner-vehicles'
import { LoanerLoanActions } from './components/LoanerLoanActions'
import type { LoanerBookingButtonProps } from './use-loaner-page-actions'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  availabilityPhase,
  availabilityKind,
  buildAvailabilityRows,
  loanerQuickRange,
  type AvailabilityKind,
  type AvailabilityPhase,
} from './loaner-availability'

type LoanerAvailabilityCardProps = {
  onBook: (vehicleId: string, range: { from: string; to: string }) => void
  buttonProps: (booking: LoanerBooking) => LoanerBookingButtonProps
}

type AvailabilityItem = LoanerAvailabilityResponse['data'][number]

function useAvailabilityStatusText() {
  const { t } = useTranslation('workshop')
  return (item: AvailabilityItem, blocker: LoanerBooking | undefined, asOf: Date) => {
    const customer = blocker ? getLoanerBookingCustomerLabel(blocker) : ''
    const date = blocker ? formatDateTime(blocker.plannedTo) : ''
    const texts: Record<AvailabilityKind, string> = {
      free: t('loaner.availability.free'),
      reserved: t('loaner.availability.busyBy', { customer, date }),
      overdue: t('loaner.availability.overdueAt', { customer, date }),
      maintenance: t('loaner.availability.maintenance'),
      busy: t('loaner.availability.busy'),
    }
    return texts[availabilityKind(item, blocker, asOf)]
  }
}

function AvailabilityRow({
  item,
  blocker,
  loan,
  asOf,
  onBook,
  buttonProps,
}: {
  item: AvailabilityItem
  blocker: LoanerBooking | undefined
  loan: LoanerBooking | null
  asOf: Date
  onBook: () => void
  buttonProps: LoanerAvailabilityCardProps['buttonProps']
}) {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const access = useAccess()
  const fleetActions = useMemo(() => createLoanerFleetActions(t), [t])
  const runContext: LoanerActionContext = { navigate, page: { book: onBook } }
  const statusText = useAvailabilityStatusText()
  const action = item.available ? (
    <RegistryActionByIdButton
      definitions={fleetActions}
      actionId={ENTITY_ACTION_IDS.loanerVehicleBook}
      record={{ vehicle: { id: item.vehicle.id } }}
      runContext={runContext}
      access={access}
      variant='default'
      showIcon={false}
      label={t('loaner.availability.book')}
      aria-label={t('loaner.availability.bookAria', { name: item.vehicle.displayName })}
    />
  ) : null
  return (
    <li
      data-testid={`availability-row-${item.vehicle.id}`}
      className='flex flex-col gap-2 rounded-md border border-border px-3 py-2 sm:flex-row sm:items-center sm:justify-between'
    >
      <div className='min-w-0'>
        <p className='font-medium'>{item.vehicle.displayName}</p>
        <p className='text-sm text-muted-foreground'>{statusText(item, blocker, asOf)}</p>
      </div>
      {action}
      {loan ? <LoanerLoanActions booking={loan} vehicleName={item.vehicle.displayName} buttonProps={buttonProps(loan)} /> : null}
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
  buttonProps,
}: {
  data: LoanerAvailabilityResponse | undefined
  isLoading: boolean
  isError: boolean
  rangeValid: boolean
  range: { from: string; to: string }
  from: Date
  to: Date
  onBook: LoanerAvailabilityCardProps['onBook']
  buttonProps: LoanerAvailabilityCardProps['buttonProps']
}) {
  const { t } = useTranslation('workshop')
  const bookings = useLoanerBookings().data?.data ?? []

  const rows = buildAvailabilityRows(data, bookings, { from, to })
  const phase = availabilityPhase({ rangeValid, isError, isLoading, itemCount: rows.length })

  const views: Record<AvailabilityPhase, ReactNode> = {
    invalid: <AvailabilityMessage text={t('loaner.availability.invalidRange')} />,
    error: <AvailabilityMessage text={t('loaner.availability.loadFailed')} alert />,
    loading: <p className='text-sm text-muted-foreground'>{t('loaner.availability.loading')}</p>,
    empty: <AvailabilityMessage text={t('loaner.availability.empty')} />,
    list: (
      <ul className='space-y-2' aria-label={t('loaner.availability.title')}>
        {rows.map(({ item, blocker, loan, asOf }) => (
          <AvailabilityRow
            key={item.vehicle.id}
            item={item}
            blocker={blocker}
            loan={loan}
            asOf={asOf}
            onBook={() => onBook(item.vehicle.id, range)}
            buttonProps={buttonProps}
          />
        ))}
      </ul>
    ),
  }
  return views[phase]
}

function QuickRange({ onPick }: { onPick: (range: { from: string; to: string }) => void }) {
  const { t } = useTranslation('workshop')
  return (
    <ToggleGroup
      type='single'
      variant='outline'
      value=''
      aria-label={t('loaner.availability.quickRange')}
      onValueChange={(kind) => {
        if (kind === 'today' || kind === 'tomorrow') onPick(loanerQuickRange(kind))
      }}
    >
      <ToggleGroupItem value='today'>
        {t('loaner.availability.today')}
      </ToggleGroupItem>
      <ToggleGroupItem value='tomorrow'>
        {t('loaner.availability.tomorrow')}
      </ToggleGroupItem>
    </ToggleGroup>
  )
}

export function LoanerAvailabilityCard({ onBook, buttonProps }: LoanerAvailabilityCardProps) {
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
          <QuickRange onPick={setRange} />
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
          buttonProps={buttonProps}
        />
      </CardContent>
    </Card>
  )
}
