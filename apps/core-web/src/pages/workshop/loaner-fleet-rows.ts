import type { TFunction } from 'i18next'

import { getLoanerBookingCustomerLabel, type LoanerBooking, type LoanerVehicle } from '@/api/loaner-vehicles'
import { formatDateTime } from '@/lib/format'
import { formatStatusLabel } from '@/lib/i18n/enum-labels'
import { formatOverdueDuration } from './components/loaner-overdue'
import { occupancyOf, sortOverdueFirst } from './loaner-fleet-occupancy'
import { formatLoanerDailyRate } from './loaner-return-cost'

export type FleetRow = {
  id: string
  displayName: string
  vehicleLabel: string
  status: LoanerVehicle['status']
  /** Open workshop order that occupies the car right now. */
  openOrderNumber?: string
  dailyRate: string
  pickerl: LoanerVehicle['pickerl']
  insuranceValidUntil: string | null
  active: boolean
  customerId: string
  customerName: string
  returnDue: string
  overdueDays: number
  overdueLabel: string
  nextReservation: string
  /** Search and sort values behind the shown texts. */
  searchFields: string[]
  statusLabel: string
  dailyRateCents: number | null
  returnDueAt: number | null
}

function fleetSearchFields({ displayName, vehicle }: LoanerVehicle, customerName: string): string[] {
  const { make = '', model = '', plate } = vehicle ?? {}
  return [displayName, make, model, `${make} ${model}`, plate ?? '', customerName]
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
    const customerName = current ? getLoanerBookingCustomerLabel(current) : ''
    return {
      id: vehicle.id,
      displayName: vehicle.displayName,
      vehicleLabel: fleetVehicleLabel(vehicle),
      status: vehicle.status,
      openOrderNumber: vehicle.openOrderNumber,
      dailyRate: formatLoanerDailyRate(vehicle.dailyRateCents, '–'),
      active: vehicle.active,
      pickerl: vehicle.pickerl,
      insuranceValidUntil: vehicle.insuranceValidUntil,
      customerId: current?.customerId ?? '',
      customerName,
      returnDue: current ? formatDateTime(current.plannedTo) : '',
      overdueDays,
      overdueLabel: current && overdueDays > 0 ? formatOverdueDuration(t, current.plannedTo, now) : '',
      nextReservation: nextReservationLabel(next, t),
      searchFields: fleetSearchFields(vehicle, customerName),
      statusLabel: formatStatusLabel(vehicle.status),
      dailyRateCents: vehicle.dailyRateCents ?? null,
      returnDueAt: current ? Date.parse(current.plannedTo) : null,
    }
  })
  return sortOverdueFirst(mapped)
}
