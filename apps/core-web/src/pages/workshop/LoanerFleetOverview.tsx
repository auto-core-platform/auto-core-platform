import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import type { LoanerBooking, LoanerVehicle } from '@/api/loaner-vehicles'
import { weekDays } from './loaner-fleet-finder'
import type { LoanerPeriod } from './loaner-datetime'
import type { LoanerFleetButtonProps } from './LoanerBookVehicleButton'
import { LoanerFleetToolbar } from './LoanerFleetToolbar'
import { LoanerWeekView } from './LoanerWeekView'
import type { LoanerFleetFinder } from './use-loaner-fleet-finder'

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
      {finder.view === 'list' ? (
        list
      ) : (
        <>
          {finder.filteredOut ? <p className='text-sm text-muted-foreground'>{t('loaner.finder.emptyFilter')}</p> : null}
          <LoanerWeekView
            vehicles={finder.rows.flatMap((row) => byId.get(row.id) ?? [])}
            bookings={bookings ?? []}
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
