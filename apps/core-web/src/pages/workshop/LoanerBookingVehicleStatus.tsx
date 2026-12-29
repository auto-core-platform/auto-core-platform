import { useTranslation } from 'react-i18next'

import { getLoanerBookingCustomerLabel } from '@/api/loaner-vehicles'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { formatDateTime } from '@/lib/format'
import type { BookingVehicleCheck } from './loaner-booking-vehicle'

type Alternative = { id: string; label: string }

function useStatusText() {
  const { t } = useTranslation('workshop')
  return ({ kind, blocker, orderNumber }: BookingVehicleCheck) => {
    const customer = blocker ? getLoanerBookingCustomerLabel(blocker) : ''
    const texts: Record<BookingVehicleCheck['kind'], string> = {
      checking: t('loaner.bookingForm.checking'),
      unknown: '',
      free: t('loaner.availability.free'),
      reserved: blocker
        ? t('loaner.bookingForm.busyRange', {
            customer,
            from: formatDateTime(blocker.plannedFrom),
            to: formatDateTime(blocker.plannedTo),
          })
        : t('loaner.availability.busy'),
      overdue: t('loaner.availability.overdueAt', { customer, date: blocker ? formatDateTime(blocker.plannedTo) : '' }),
      order: t('loaner.availability.openOrder', { orderNumber }),
      maintenance: t('loaner.availability.maintenance'),
      busy: t('loaner.availability.busy'),
    }
    return texts[kind]
  }
}

/** Names the vehicle the dialog books and whether it is free in the chosen period; offers free ones when it is not. */
export function LoanerBookingVehicleStatus({
  label,
  check,
  alternatives,
  onSwitch,
}: {
  label: string
  check: BookingVehicleCheck
  alternatives: Alternative[]
  onSwitch: (vehicleId: string) => void
}) {
  const { t } = useTranslation('workshop')
  const statusText = useStatusText()
  const text = statusText(check)
  const blocked = check.kind !== 'free' && check.kind !== 'checking' && check.kind !== 'unknown'
  return (
    <div className='space-y-2' data-testid='booking-vehicle'>
      <p className='text-base font-medium md:text-sm'>{label}</p>
      {text ? (
        <p
          data-testid='booking-vehicle-status'
          role={blocked ? 'alert' : 'status'}
          className={blocked ? 'text-base text-destructive md:text-sm' : 'text-base text-muted-foreground md:text-sm'}
        >
          {text}
        </p>
      ) : null}
      {blocked ? (
        <div className='space-y-2'>
          <p className='text-base text-muted-foreground md:text-sm'>
            {alternatives.length > 0 ? t('loaner.bookingForm.freeVehicles') : t('loaner.bookingForm.noneFree')}
          </p>
          {alternatives.length > 0 ? (
            <ToggleGroup
              type='single'
              variant='outline'
              value=''
              aria-label={t('loaner.bookingForm.freeVehicles')}
              className='flex-wrap justify-start'
              onValueChange={(vehicleId) => vehicleId && onSwitch(vehicleId)}
            >
              {alternatives.map((vehicle) => (
                <ToggleGroupItem
                  key={vehicle.id}
                  value={vehicle.id}
                  className='min-h-11'
                  aria-label={t('loaner.bookingForm.switchTo', { name: vehicle.label })}
                >
                  {vehicle.label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
