import type { TFunction } from 'i18next'

import { getLoanerBookingCustomerLabel, type LoanerBooking, type LoanerVehicle } from '@/api/loaner-vehicles'
import { formatDateTime } from '@/lib/format'
import { occupancyOf } from './loaner-fleet-occupancy'

/** The lines under the "return logged" toast: the next reservation of the car and the preparation step. */
export function buildReturnNotice(
  result: { loanerVehicleId: string; vehicleStatus?: LoanerVehicle['status'] },
  bookings: LoanerBooking[],
  t: TFunction<'workshop'>,
  now: Date = new Date(),
): string | undefined {
  const { next } = occupancyOf(bookings, result.loanerVehicleId, now)
  const lines: string[] = []
  if (next) {
    lines.push(
      t('loaner.returnNotice.next', {
        from: formatDateTime(next.plannedFrom),
        customer: getLoanerBookingCustomerLabel(next),
      }),
    )
  }
  if (result.vehicleStatus === 'PREPARATION') lines.push(t('loaner.returnNotice.prepare'))
  return lines.length > 0 ? lines.join(' ') : undefined
}
