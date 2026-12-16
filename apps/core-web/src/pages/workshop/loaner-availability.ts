import type { LoanerBooking } from '@/api/loaner-vehicles'
import { toLocalDateTimeInput } from './loaner-datetime'
import { occupancyOf } from './loaner-fleet-occupancy'

export type LoanerQuickRange = 'today' | 'tomorrow'

function atHour(base: Date, dayOffset: number, hour: number) {
  const date = new Date(base)
  date.setDate(date.getDate() + dayOffset)
  date.setHours(hour, 0, 0, 0)
  return date
}

/** Counter hours 08:00–17:00 of today or tomorrow; "today" starts now once 08:00 has passed. */
export function loanerQuickRange(kind: LoanerQuickRange, now: Date = new Date()) {
  const dayOffset = kind === 'tomorrow' ? 1 : 0
  const opening = atHour(now, dayOffset, 8)
  const closing = atHour(now, dayOffset, 17)
  const from = kind === 'today' && now > opening ? now : opening
  const to = closing > from ? closing : new Date(from.getTime() + 60 * 60_000)
  return { from: toLocalDateTimeInput(from.toISOString()), to: toLocalDateTimeInput(to.toISOString()) }
}

/**
 * The booking that blocks a vehicle in the window, using the same rule as the booking check:
 * a reservation that overlaps, or a handed-over loan that overlaps or is already overdue.
 */
export function findBlockingBooking(
  bookings: LoanerBooking[],
  vehicleId: string,
  window: { from: Date; to: Date },
  asOf: Date,
) {
  const blocking = bookings.filter((booking) => {
    if (booking.loanerVehicleId !== vehicleId) return false
    const plannedFrom = new Date(booking.plannedFrom)
    const plannedTo = new Date(booking.plannedTo)
    if (booking.status === 'RESERVED') {
      return plannedFrom < window.to && plannedTo > window.from
    }
    if (booking.status === 'HANDED_OVER') {
      return plannedFrom < window.to && (plannedTo > window.from || plannedTo <= asOf)
    }
    return false
  })
  // The vehicle is busy until the last blocking booking ends.
  return blocking.sort((a, b) => new Date(b.plannedTo).getTime() - new Date(a.plannedTo).getTime())[0]
}

export type AvailabilityPhase = 'invalid' | 'error' | 'loading' | 'empty' | 'list'

export function availabilityPhase(state: {
  rangeValid: boolean
  isError: boolean
  isLoading: boolean
  itemCount: number
}): AvailabilityPhase {
  if (!state.rangeValid) return 'invalid'
  if (state.isError) return 'error'
  if (state.isLoading) return 'loading'
  return state.itemCount === 0 ? 'empty' : 'list'
}

type AvailabilityItemLike = { vehicle: { id: string; status?: string }; available: boolean }
type AvailabilityData<T extends AvailabilityItemLike> = {
  from?: string
  to?: string
  asOf?: string
  data: T[]
}

/** Each vehicle with the booking that blocks it and its loan in progress; the window and "as of" come from the response. */
export function buildAvailabilityRows<T extends AvailabilityItemLike>(
  data: AvailabilityData<T> | undefined,
  bookings: LoanerBooking[],
  fallback: { from: Date; to: Date },
) {
  const asOf = data?.asOf ? new Date(data.asOf) : new Date()
  const window = {
    from: data?.from ? new Date(data.from) : fallback.from,
    to: data?.to ? new Date(data.to) : fallback.to,
  }
  return (data?.data ?? []).map((item) => {
    const blocker = item.available ? undefined : findBlockingBooking(bookings, item.vehicle.id, window, asOf)
    // The loan in progress, whatever the window: an issued car always keeps its way back.
    const loan = occupancyOf(bookings, item.vehicle.id, asOf).current
    return { item, blocker, loan, asOf }
  })
}

export type AvailabilityKind = 'free' | 'reserved' | 'overdue' | 'maintenance' | 'busy'

/** Why a row is free or booked: an overdue loan has no known end, so it is told apart from a reservation. */
export function availabilityKind(
  item: { available: boolean; vehicle: { status?: string } },
  blocker: Pick<LoanerBooking, 'status' | 'plannedTo'> | undefined,
  asOf: Date,
): AvailabilityKind {
  if (item.available) return 'free'
  if (blocker) {
    return blocker.status === 'HANDED_OVER' && new Date(blocker.plannedTo) <= asOf ? 'overdue' : 'reserved'
  }
  return item.vehicle.status === 'MAINTENANCE' ? 'maintenance' : 'busy'
}
