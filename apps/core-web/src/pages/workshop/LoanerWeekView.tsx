import { useTranslation } from 'react-i18next'

import { getLoanerBookingCustomerLabel, type LoanerBooking, type LoanerVehicle } from '@/api/loaner-vehicles'
import { formatDateTime, formatIsoDatePartsLocalized } from '@/lib/format'
import { cn } from '@/lib/utils'
import { dayPeriod, isFleetVehicleBookable, weekBars, weekOrderBars, type WeekBar, type WeekOrderBar } from './loaner-fleet-finder'
import { toLocalDateTimeInput, type LoanerPeriod } from './loaner-datetime'
import { LoanerDueHints } from './LoanerDueHints'
import { LoanerBookVehicleButton, type LoanerFleetButtonProps } from './LoanerBookVehicleButton'

const GRID_CLASS = 'grid grid-cols-7 gap-0.5'
const ROW_CLASS = 'gap-1 p-2 sm:grid sm:grid-cols-[10rem_1fr] sm:gap-3'

type WeekViewProps = {
  vehicles: LoanerVehicle[]
  bookings: LoanerBooking[]
  /** While bookings are unknown no day counts as free. */
  bookingsKnown: boolean
  days: Date[]
  buttonProps: LoanerFleetButtonProps
  onBook: (vehicleId: string, range: LoanerPeriod) => void
  onSelect: (vehicleId: string) => void
}

function useDayLabel() {
  const { i18n } = useTranslation('workshop')
  return (day: Date) =>
    formatIsoDatePartsLocalized(toLocalDateTimeInput(day.toISOString()).slice(0, 10), i18n.language, {
      weekday: 'short',
      day: '2-digit',
      month: '2-digit',
    })
}

function barClassName(bar: WeekBar) {
  if (bar.overdue) return 'bg-destructive text-destructive-foreground'
  return bar.booking.status === 'HANDED_OVER' ? 'bg-primary text-primary-foreground' : 'bg-secondary text-secondary-foreground'
}

function BookingBar({ bar, onSelect }: { bar: WeekBar; onSelect: () => void }) {
  const { t } = useTranslation('workshop')
  const customer = getLoanerBookingCustomerLabel(bar.booking)
  const details = t('loaner.finder.barAria', {
    customer,
    from: formatDateTime(bar.booking.plannedFrom),
    to: formatDateTime(bar.booking.plannedTo),
  })
  return (
    <button
      type='button'
      data-testid={`loaner-week-bar-${bar.booking.id}`}
      data-action-exempt='ui-state'
      aria-label={bar.overdue ? `${t('loaner.finder.state.overdue')}: ${details}` : details}
      className={cn('min-h-11 truncate rounded-md px-1 text-left text-xs font-medium', barClassName(bar))}
      style={{ gridColumn: `${bar.first + 1} / ${bar.last + 2}` }}
      onClick={onSelect}
    >
      {customer}
    </button>
  )
}

function OrderBar({ bar }: { bar: WeekOrderBar }) {
  const { t } = useTranslation('workshop')
  const label = t('loaner.availability.openOrder', { orderNumber: bar.orderNumber })
  return (
    <p
      title={label}
      className='flex min-h-11 min-w-0 items-center rounded-md border bg-muted px-1 text-xs font-medium'
      style={{ gridColumn: `${bar.first + 1} / ${bar.last + 2}` }}
    >
      <span className='truncate'>{label}</span>
    </p>
  )
}

/** The free days of one vehicle: a click opens the booking for that day. */
function Gaps({ vehicle, bars, days, buttonProps, onBook }: Omit<WeekViewProps, 'vehicles' | 'bookings' | 'bookingsKnown' | 'onSelect'> & { vehicle: LoanerVehicle; bars: { first: number; last: number }[] }) {
  const { t } = useTranslation('workshop')
  const dayLabel = useDayLabel()
  return days.map((day, index) => {
    const range = dayPeriod(day)
    if (!range || bars.some((bar) => bar.first <= index && index <= bar.last)) return null
    return (
      <div key={day.toISOString()} className='row-start-1' style={{ gridColumnStart: index + 1 }}>
        <LoanerBookVehicleButton
          vehicle={vehicle}
          buttonProps={buttonProps}
          onBook={() => onBook(vehicle.id, range)}
          variant='ghost'
          className='h-11 w-full min-w-0 border border-dashed border-input px-0 text-muted-foreground'
          label='+'
          ariaLabel={t('loaner.finder.gapAria', { name: vehicle.displayName, day: dayLabel(day) })}
        />
      </div>
    )
  })
}

function VehicleWeek({ vehicle, ...props }: Omit<WeekViewProps, 'vehicles'> & { vehicle: LoanerVehicle }) {
  const { t } = useTranslation('workshop')
  const bars = weekBars(props.bookings, vehicle.id, props.days)
  const orderBars = weekOrderBars(vehicle, props.days)
  return (
    <li className={ROW_CLASS} data-testid={`loaner-week-row-${vehicle.id}`}>
      <div className='min-w-0 self-center'>
        <p className='truncate text-sm font-medium'>{vehicle.displayName}</p>
        {vehicle.status === 'MAINTENANCE' ? (
          <p className='text-xs text-muted-foreground'>{t('loaner.finder.state.workshop')}</p>
        ) : null}
        <LoanerDueHints pickerl={vehicle.pickerl} insuranceValidUntil={vehicle.insuranceValidUntil} />
      </div>
      <div className={cn(GRID_CLASS, 'grid-flow-row-dense auto-rows-[2.75rem]')}>
        {props.bookingsKnown && isFleetVehicleBookable(vehicle) ? <Gaps vehicle={vehicle} bars={[...bars, ...orderBars]} {...props} /> : null}
        {bars.map((bar) => (
          <BookingBar key={bar.booking.id} bar={bar} onSelect={() => props.onSelect(vehicle.id)} />
        ))}
        {orderBars.map((bar) => (
          <OrderBar key={bar.orderNumber} bar={bar} />
        ))}
      </div>
    </li>
  )
}

/** Vehicle × day for seven days: a bar per booking or open order, a button per free day. */
export function LoanerWeekView({ vehicles, ...props }: WeekViewProps) {
  const { t } = useTranslation('workshop')
  const dayLabel = useDayLabel()
  return (
    <div className='rounded-md border' data-testid='loaner-week-view'>
      <div className={cn(ROW_CLASS, 'border-b')} aria-hidden='true'>
        <span className='max-sm:hidden' />
        <div className={cn(GRID_CLASS, 'text-center text-xs text-muted-foreground')}>
          {props.days.map((day) => (
            <span key={day.toISOString()}>{dayLabel(day)}</span>
          ))}
        </div>
      </div>
      <ul className='divide-y' aria-label={t('loaner.finder.weekAria')}>
        {vehicles.map((vehicle) => (
          <VehicleWeek key={vehicle.id} vehicle={vehicle} {...props} />
        ))}
      </ul>
    </div>
  )
}
