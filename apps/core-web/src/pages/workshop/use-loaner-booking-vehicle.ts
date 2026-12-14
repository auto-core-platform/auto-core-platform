import { useLoanerAvailability, useLoanerBookings, type LoanerVehicle } from '@/api/loaner-vehicles'
import type { LoanerPeriod } from './loaner-datetime'
import { bookingVehicleLabel, checkBookingVehicle, freeAlternatives } from './loaner-booking-vehicle'

/** Name and availability of the vehicle a new booking is for, checked as soon as the period is valid. */
export function useLoanerBookingVehicle(vehicleId: string | null, range: LoanerPeriod, fleet: LoanerVehicle[], check: boolean) {
  const from = new Date(range.from)
  const to = new Date(range.to)
  const rangeValid = !Number.isNaN(from.getTime()) && !Number.isNaN(to.getTime()) && from < to
  const enabled = check && rangeValid && Boolean(vehicleId)
  const availability = useLoanerAvailability(enabled ? from.toISOString() : '', enabled ? to.toISOString() : '', { enabled })
  const bookings = useLoanerBookings().data?.data ?? []
  const data = enabled ? availability.data : undefined
  const result = enabled
    ? checkBookingVehicle(vehicleId, { data, loading: availability.isLoading, bookings, window: { from, to } })
    : { kind: 'unknown' as const }
  return {
    label: bookingVehicleLabel(fleet, vehicleId, data?.data.find((item) => item.vehicle.id === vehicleId)?.vehicle.displayName),
    ...result,
    alternatives: freeAlternatives(data, vehicleId).map((vehicle) => ({ id: vehicle.id, label: bookingVehicleLabel(fleet, vehicle.id, vehicle.displayName) })),
  }
}
