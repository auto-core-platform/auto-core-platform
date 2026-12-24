import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import type { LoanerBooking, LoanerVehicle } from '@/api/loaner-vehicles'
import { weekDays } from './loaner-fleet-finder'
import type { LoanerPeriod } from './loaner-datetime'
import type { LoanerFleetButtonProps } from './LoanerBookVehicleButton'
import { LoanerFleetToolbar } from './LoanerFleetToolbar'
import { LoanerWeekView } from './LoanerWeekView'
import type { BookingsPhase, LoanerFleetFinder } from './use-loaner-fleet-finder'

function BookingsMessage({ phase }: { phase: BookingsPhase }) {
  const { t } = useTranslation('workshop')
  if (phase === 'known') return null
  return phase === 'failed' ? (
    <p role='alert' className='text-sm text-destructive'>
      {t('loaner.finder.bookingsFailed')}
    </p>
  ) : (
    <p className='text-sm text-muted-foreground'>{t('loaner.availability.loading')}</p>
  )
}

/** The toolbar and, below it, the fleet as list (`list`) or as week. */
export function LoanerFleetOverview({
  finder,
  list,
  fleet,
  bookings,
  buttonProps,
  onBook,
  onSelect,
}: {
  finder: LoanerFleetFinder
  list: ReactNode
  fleet: LoanerVehicle[] | undefined
  bookings: LoanerBooking[] | undefined
  buttonProps: LoanerFleetButtonProps
  onBook: (vehicleId: string, range: LoanerPeriod) => void
  onSelect: (vehicleId: string) => void
}) {
  const { t } = useTranslation('workshop')
  const byId = new Map((fleet ?? []).map((vehicle) => [vehicle.id, vehicle]))
  return (
    <div className='space-y-4'>
      <LoanerFleetToolbar finder={finder} />
      <BookingsMessage phase={finder.bookingsPhase} />
      {finder.unresolved ? null : finder.view === 'list' ? (
        list
      ) : (
        <>
          {finder.filteredOut ? <p className='text-sm text-muted-foreground'>{t('loaner.finder.emptyFilter')}</p> : null}
          <LoanerWeekView
            vehicles={finder.rows.flatMap((row) => byId.get(row.id) ?? [])}
            bookings={bookings ?? []}
            bookingsKnown={finder.bookingsPhase === 'known'}
            days={weekDays(finder.period.from)}
            buttonProps={buttonProps}
            onBook={onBook}
            onSelect={onSelect}
          />
        </>
      )}
    </div>
  )
}
