import type { TFunction } from 'i18next'

import { getLoanerBookingCustomerLabel, type LoanerBooking, type LoanerVehicle } from '@/api/loaner-vehicles'
import { formatDateTime } from '@/lib/format'
import { formatOverdueDuration } from './components/loaner-overdue'
import { occupancyOf, sortOverdueFirst } from './loaner-fleet-occupancy'
import { formatLoanerDailyRate } from './loaner-return-cost'

export type FleetRow = {
  id: string
  displayName: string
  vehicleLabel: string
  status: LoanerVehicle['status']
  dailyRate: string
  active: boolean
  customerId: string
  customerName: string
  returnDue: string
  overdueDays: number
  overdueLabel: string
  nextReservation: string
}

export function fleetVehicleLabel(vehicle: LoanerVehicle) {
  if (vehicle.vehicle) {
    const plate = vehicle.vehicle.plate ? ` · ${vehicle.vehicle.plate}` : ''
    return `${vehicle.vehicle.year} ${vehicle.vehicle.make} ${vehicle.vehicle.model}${plate}`
  }
  return vehicle.displayName
}

function nextReservationLabel(next: LoanerBooking | null | undefined, t: TFunction<'workshop'>) {
  if (!next) return ''
  const range = t('loaner.nextReservationRange', {
    from: formatDateTime(next.plannedFrom),
    to: formatDateTime(next.plannedTo),
  })
  return `${getLoanerBookingCustomerLabel(next)} · ${range}`
}

/** One table row per loaner vehicle: who has it, when it is due back and what is booked next; overdue first. */
export function buildFleetRows(
  fleet: LoanerVehicle[],
  bookings: LoanerBooking[],
  t: TFunction<'workshop'>,
  now: Date = new Date(),
): FleetRow[] {
  const mapped = fleet.map((vehicle) => {
    const { current, next, overdueDays } = occupancyOf(bookings, vehicle.id, now)
    return {
      id: vehicle.id,
      displayName: vehicle.displayName,
      vehicleLabel: fleetVehicleLabel(vehicle),
      status: vehicle.status,
      dailyRate: formatLoanerDailyRate(vehicle.dailyRateCents, t('loaner.cost.noRate')),
      active: vehicle.active,
      customerId: current?.customerId ?? '',
      customerName: current ? getLoanerBookingCustomerLabel(current) : '',
      returnDue: current ? formatDateTime(current.plannedTo) : '',
      overdueDays,
      overdueLabel: current && overdueDays > 0 ? formatOverdueDuration(t, current.plannedTo, now) : '',
      nextReservation: nextReservationLabel(next, t),
    }
  })
  return sortOverdueFirst(mapped)
}
