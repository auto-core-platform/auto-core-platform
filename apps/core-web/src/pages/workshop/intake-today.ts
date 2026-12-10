import type { PlannerBooking } from '@/api/workshop'
import { formatTimeInZone } from '@/lib/format/display'

export type IntakeTodayState = 'expected' | 'overdue' | 'accepted'

export interface IntakeTodayRow {
  orderId: string
  orderNumber: string
  time: string
  customerName: string
  plate: string
  vehicle: string
  state: IntakeTodayState
}

/** Orders still waiting for check-in; every later status counts as accepted. */
function stateOf(booking: PlannerBooking, now: number): IntakeTodayState {
  if (booking.status !== 'SCHEDULED') return 'accepted'
  return Date.parse(booking.scheduledStartAt) < now ? 'overdue' : 'expected'
}

/** Today's booked orders by start time; floor occupancy without an appointment is left out. */
export function buildIntakeTodayRows(
  bookings: PlannerBooking[],
  now: number,
  timeZone: string,
): IntakeTodayRow[] {
  return bookings
    .filter((booking) => booking.occupancyKind === 'BOOKING')
    .sort((a, b) => Date.parse(a.scheduledStartAt) - Date.parse(b.scheduledStartAt))
    .map((booking) => ({
      orderId: booking.orderId,
      orderNumber: booking.orderNumber,
      time: formatTimeInZone(booking.scheduledStartAt, timeZone) ?? '',
      customerName: booking.customer?.displayName ?? '',
      plate: booking.vehicle.plate ?? '',
      vehicle: `${booking.vehicle.make} ${booking.vehicle.model}`,
      state: stateOf(booking, now),
    }))
}

/** The search narrows the day list first: customer, plate, vehicle or order number. */
export function filterIntakeTodayRows(rows: IntakeTodayRow[], search: string): IntakeTodayRow[] {
  const needle = search.trim().toLowerCase()
  if (!needle) return rows
  return rows.filter((row) =>
    [row.customerName, row.plate, row.vehicle, row.orderNumber].some((value) =>
      value.toLowerCase().includes(needle),
    ),
  )
}
