import type { LoanerAvailabilityResponse, LoanerBooking, LoanerVehicle } from '@/api/loaner-vehicles'
import { availabilityKind, buildAvailabilityRows, type AvailabilityKind } from './loaner-availability'
import { fleetVehicleLabel } from './loaner-fleet-rows'

/** `checking` while the answer is on its way, `unknown` when the vehicle is not part of it (the server still decides). */
export type BookingVehicleKind = AvailabilityKind | 'checking' | 'unknown'

export type BookingVehicleCheck = { kind: BookingVehicleKind; blocker?: LoanerBooking; orderNumber?: string }

/** "Renault Captur · W-ERS3UA": the vehicle the dialog books, from the fleet, else the display name. */
export function bookingVehicleLabel(fleet: LoanerVehicle[], vehicleId: string | null, fallback = '') {
  const vehicle = fleet.find((candidate) => candidate.id === vehicleId)
  return vehicle ? fleetVehicleLabel(vehicle) : fallback
}

/** Whether the vehicle is free, booked (by whom) or overdue in the window, from the availability answer. */
export function checkBookingVehicle(
  vehicleId: string | null,
  state: { data: LoanerAvailabilityResponse | undefined; loading: boolean; bookings: LoanerBooking[]; window: { from: Date; to: Date } },
): BookingVehicleCheck {
  if (!state.data) return { kind: state.loading ? 'checking' : 'unknown' }
  const row = buildAvailabilityRows(state.data, state.bookings, state.window).find(({ item }) => item.vehicle.id === vehicleId)
  if (!row) return { kind: 'unknown' }
  return {
    kind: availabilityKind(row.item, row.blocker, row.asOf),
    blocker: row.blocker,
    orderNumber: row.item.openOrderNumber,
  }
}

/** The other vehicles that are free in the same window. */
export function freeAlternatives(data: LoanerAvailabilityResponse | undefined, vehicleId: string | null) {
  return (data?.data ?? []).filter((item) => item.available && item.vehicle.id !== vehicleId).map((item) => item.vehicle)
}

/** Booking is only held back by a known conflict; while checking or on a failed check the server decides. */
export function isBookingVehicleBlocked(kind: BookingVehicleKind) {
  return kind === 'reserved' || kind === 'overdue' || kind === 'order' || kind === 'maintenance' || kind === 'busy'
}
