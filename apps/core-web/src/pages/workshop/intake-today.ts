import type { PlannerBooking } from '@/api/workshop'
import { formatDate, formatTimeInZone } from '@/lib/format/display'

export type IntakeTodayState = 'expected' | 'overdue' | 'accepted'

export interface IntakeTodayRow {
  orderId: string
  orderNumber: string
  time: string
  /** Day of the appointment in the site zone; shown for overdue appointments of earlier days. */
  date: string
  customerId: string | null
  customerName: string
  vehicleId: string
  plate: string
  vehicle: string
  state: IntakeTodayState
}

/** Orders still waiting for check-in; every later status counts as accepted. */
function stateOf(booking: PlannerBooking, now: number): IntakeTodayState {
  if (booking.status !== 'SCHEDULED') return 'accepted'
  return Date.parse(booking.scheduledStartAt) < now ? 'overdue' : 'expected'
}

function byStart(a: PlannerBooking, b: PlannerBooking): number {
  return Date.parse(a.scheduledStartAt) - Date.parse(b.scheduledStartAt)
}

function toRow(booking: PlannerBooking, now: number, timeZone: string): IntakeTodayRow {
  return {
    orderId: booking.orderId,
    orderNumber: booking.orderNumber,
    time: formatTimeInZone(booking.scheduledStartAt, timeZone) ?? '',
    date: formatDate(booking.scheduledStartAt, { timeZone }),
    customerId: booking.customer?.id ?? null,
    customerName: booking.customer?.displayName ?? '',
    vehicleId: booking.vehicle.id,
    plate: booking.vehicle.plate ?? '',
    vehicle: `${booking.vehicle.make} ${booking.vehicle.model}`,
    state: stateOf(booking, now),
  }
}

/** Today's appointments by start time. Floor occupancy and bookings that merely overlap today (started before `fromMs`) are left out. */
export function buildIntakeTodayRows(
  bookings: PlannerBooking[],
  now: number,
  timeZone: string,
  range: { fromMs: number; toMs: number },
): IntakeTodayRow[] {
  return bookings
    .filter((booking) => {
      const start = Date.parse(booking.scheduledStartAt)
      // An overdue running order planned today stays listed as accepted; one that ended on an earlier day has a synthetic start.
      const isToday = booking.occupancyKind === 'BOOKING' || (booking.occupancyKind === 'OVERDUE_ON_FLOOR' && Date.parse(booking.overdueSince ?? '') >= range.fromMs)
      return isToday && start >= range.fromMs && start < range.toMs
    })
    .sort(byStart)
    .map((booking) => toRow(booking, now, timeZone))
}

/** Still-open appointments (SCHEDULED) that started before `beforeMs`: overdue from an earlier day, oldest first. */
export function buildOverdueIntakeRows(
  bookings: PlannerBooking[],
  now: number,
  timeZone: string,
  beforeMs: number,
): IntakeTodayRow[] {
  return bookings
    .filter((booking) => booking.status === 'SCHEDULED' && booking.occupancyKind === 'BOOKING' && Date.parse(booking.scheduledStartAt) < beforeMs)
    .sort(byStart)
    .map((booking) => toRow(booking, now, timeZone))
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
