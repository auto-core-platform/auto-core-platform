import type { IntakeDayOrder, PlannerBooking, PlannerGridResponse } from '@/api/workshop'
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
  /** The customer comes back for the rest: arrival is checked in on the order, not accepted again (AUT-4621). */
  secondVisit: boolean
  /** Short reason for the visit; empty when none was noted. */
  concern: string
  loanerCar: boolean
  checkInOpen: boolean
}

/** What a day-list row is built from: a bay booking, or a timed order that has no bay yet. */
export type IntakeAppointment = Pick<
  PlannerBooking,
  | 'orderId'
  | 'orderNumber'
  | 'status'
  | 'occupancyKind'
  | 'scheduledStartAt'
  | 'bringAt'
  | 'overdueSince'
  | 'customer'
  | 'carWithCustomer'
  | 'reportedIssue'
  | 'loanerCar'
> & {
  vehicle: PlannerBooking['vehicle'] | null
}

/**
 * The planner lists only orders with a bay under `bookings`. An appointment booked by phone has none yet, so the timed
 * ones of `unassignedOrders` belong on the day list too (AUT-2836).
 */
export function intakeAppointments(planner: Pick<PlannerGridResponse, 'bookings' | 'unassignedOrders'> | undefined): IntakeAppointment[] {
  const withoutBay = (planner?.unassignedOrders ?? []).flatMap(({ scheduledStartAt, customer, vehicle, ...order }) =>
    scheduledStartAt
      ? [{ ...order, scheduledStartAt, customer: customer ?? null, vehicle: vehicle ?? null, occupancyKind: 'BOOKING' as const }]
      : [],
  )
  return [...(planner?.bookings ?? []), ...withoutBay]
}

/** True when the planner cut off its list of orders without a bay and a hidden one could be an appointment. */
export function hasHiddenIntakeAppointments(planner: Pick<PlannerGridResponse, 'unassignedOrders' | 'unassignedTotal'> | undefined): boolean {
  const listed = planner?.unassignedOrders ?? []
  // Sorted by start with the undated last: once an undated one is listed, every appointment is.
  return (planner?.unassignedTotal ?? 0) > listed.length && listed.every((order) => Boolean(order.scheduledStartAt))
}

/** Not on site yet: a new appointment, or the next visit of a car the customer took along (AUT-4621). */
function awaitsArrival(booking: IntakeAppointment): boolean {
  return booking.status === 'SCHEDULED' || Boolean(booking.carWithCustomer)
}

/** AUT-4622: when the customer is expected: the bring time, else the start. A floor card has a synthetic start. */
function expectedAt(booking: IntakeAppointment): string {
  return (booking.occupancyKind === 'BOOKING' && booking.bringAt) || booking.scheduledStartAt
}

/** Orders still waiting for check-in; every later status counts as accepted. */
function stateOf(booking: IntakeAppointment, now: number): IntakeTodayState {
  if (!awaitsArrival(booking)) return 'accepted'
  return Date.parse(expectedAt(booking)) < now ? 'overdue' : 'expected'
}

function byStart(a: IntakeAppointment, b: IntakeAppointment): number {
  return Date.parse(expectedAt(a)) - Date.parse(expectedAt(b))
}

function vehicleColumns(vehicle: IntakeAppointment['vehicle']): Pick<IntakeTodayRow, 'vehicleId' | 'plate' | 'vehicle'> {
  if (!vehicle) return { vehicleId: '', plate: '', vehicle: '' }
  return { vehicleId: vehicle.id, plate: vehicle.plate ?? '', vehicle: `${vehicle.make} ${vehicle.model}` }
}

function toRow(booking: IntakeAppointment, now: number, timeZone: string): IntakeTodayRow {
  return {
    orderId: booking.orderId,
    orderNumber: booking.orderNumber,
    time: formatTimeInZone(expectedAt(booking), timeZone) ?? '',
    date: formatDate(expectedAt(booking), { timeZone }),
    customerId: booking.customer?.id ?? null,
    customerName: booking.customer?.displayName ?? '',
    ...vehicleColumns(booking.vehicle),
    state: stateOf(booking, now),
    secondVisit: Boolean(booking.carWithCustomer),
    concern: booking.reportedIssue ?? '',
    loanerCar: Boolean(booking.loanerCar),
    checkInOpen: false,
  }
}

/** AUT-3923: who was accepted that day, open check-ins first, each group by the time of acceptance. */
export function buildIntakeAcceptedRows(orders: IntakeDayOrder[], timeZone: string): IntakeTodayRow[] {
  return [...orders]
    .sort((a, b) => Number(b.checkInOpen) - Number(a.checkInOpen) || Date.parse(a.acceptedAt) - Date.parse(b.acceptedAt))
    .map((order) => ({
      orderId: order.orderId,
      orderNumber: order.orderNumber,
      time: formatTimeInZone(order.acceptedAt, timeZone) ?? '',
      date: formatDate(order.acceptedAt, { timeZone }),
      customerId: order.customer?.id ?? null,
      customerName: order.customer?.displayName ?? '',
      ...vehicleColumns(order.vehicle),
      state: 'accepted',
      secondVisit: false,
      concern: order.reportedIssue ?? '',
      loanerCar: order.loanerCar,
      checkInOpen: order.checkInOpen,
    }))
}

/** Today's appointments by start time. Floor occupancy and bookings that merely overlap today (started before `fromMs`) are left out. */
export function buildIntakeTodayRows(
  bookings: IntakeAppointment[],
  now: number,
  timeZone: string,
  range: { fromMs: number; toMs: number },
): IntakeTodayRow[] {
  return bookings
    .filter((booking) => {
      const start = Date.parse(expectedAt(booking))
      // An overdue running order planned today stays listed as accepted; one that ended on an earlier day has a synthetic start.
      const isToday = booking.occupancyKind === 'BOOKING' || (booking.occupancyKind === 'OVERDUE_ON_FLOOR' && Date.parse(booking.overdueSince ?? '') >= range.fromMs)
      return isToday && start >= range.fromMs && start < range.toMs
    })
    .sort(byStart)
    .map((booking) => toRow(booking, now, timeZone))
}

/** Still-open appointments (not on site yet) expected before `beforeMs`: overdue from an earlier day, oldest first. */
export function buildOverdueIntakeRows(
  bookings: IntakeAppointment[],
  now: number,
  timeZone: string,
  beforeMs: number,
): IntakeTodayRow[] {
  return bookings
    .filter((booking) => awaitsArrival(booking) && booking.occupancyKind === 'BOOKING' && Date.parse(expectedAt(booking)) < beforeMs)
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
