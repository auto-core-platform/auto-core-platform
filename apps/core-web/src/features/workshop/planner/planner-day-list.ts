import type { components } from '@/api/generated/openapi'
import type { PlannerBooking } from '@/api/workshop'
import type { PlannerUnassignedOrder } from '@/components/workshop/planner/PlannerUnassignedBar'
import { formatDateShort, formatTimeInZone } from '@/lib/format/display'
import { formatLocalDateInZone, localDateRangeToUtc } from '@/lib/format/timezone'
import { addLocalDays } from './planner-time'

export type PlannerDayListSort = 'time' | 'mechanic'

export type PlannerDayListRow = {
  orderId: string
  startIso: string
  endIso: string
  /** Set for cars that are on the floor without a valid planned slot. */
  floor: 'overdue' | 'inShop' | null
  bayName: string | null
  plate: string | null
  vehicle: string | null
  customer: string | null
  concern: string | null
  mechanic: string | null
  pickupIso: string | null
}

type DayListSource = {
  date: string
  timezone: string
  bookings: PlannerBooking[]
  unassignedOrders: PlannerUnassignedOrder[]
  bays: components['schemas']['PlannerBayDto'][]
}

const FLOOR_BY_KIND: Record<PlannerBooking['occupancyKind'], PlannerDayListRow['floor']> = {
  BOOKING: null,
  OVERDUE_ON_FLOOR: 'overdue',
  UNSCHEDULED_ON_FLOOR: 'inShop',
}

function vehicleName(vehicle: PlannerBooking['vehicle'] | null | undefined): string | null {
  return vehicle ? [vehicle.make, vehicle.model].filter(Boolean).join(' ') || null : null
}

/** The order mechanic, plus everyone else who has hours on the order. */
function mechanicNames(booking: PlannerBooking): string | null {
  const names = [booking.mechanicName, ...(booking.mechanicShares ?? []).map((share) => share.mechanicName)]
  return [...new Set(names.filter(Boolean))].join(', ') || null
}

type ListedOrder = PlannerBooking | PlannerUnassignedOrder

function sharedCells(order: ListedOrder) {
  return {
    orderId: order.orderId,
    plate: order.vehicle?.plate ?? null,
    vehicle: vehicleName(order.vehicle),
    customer: order.customer?.displayName ?? null,
    concern: order.reportedIssue ?? null,
    pickupIso: order.pickupPromisedAt ?? null,
  }
}

/** The planned slot. An overdue card starts and ends with its place on the floor, not with the plan. */
function plannedWindow(booking: PlannerBooking) {
  return {
    startIso: booking.plannedStartAt ?? booking.scheduledStartAt,
    endIso: booking.overdueSince ?? booking.scheduledEndAt,
  }
}

/** All appointments that touch the day, with and without a bay. */
export function buildPlannerDayList({ date, timezone, bookings, unassignedOrders, bays }: DayListSource): PlannerDayListRow[] {
  const day = localDateRangeToUtc(date, addLocalDays(date, 1), timezone)
  const touchesDay = (startIso: string, endIso: string) =>
    Date.parse(startIso) < Date.parse(day.to) && Date.parse(endIso) > Date.parse(day.from)
  const bayNames = new Map(bays.map((bay) => [bay.id, bay.name]))

  const booked = bookings
    .filter((booking) => touchesDay(booking.scheduledStartAt, booking.scheduledEndAt))
    .map((booking) => ({
      ...sharedCells(booking),
      ...plannedWindow(booking),
      floor: FLOOR_BY_KIND[booking.occupancyKind],
      bayName: bayNames.get(booking.bayId) ?? null,
      mechanic: mechanicNames(booking),
    }))
  const unassigned = unassignedOrders.flatMap((order) => {
    const startIso = order.scheduledStartAt
    const endIso = order.scheduledEndAt ?? startIso
    if (!startIso || !endIso || !touchesDay(startIso, endIso)) return []
    return [{ ...sharedCells(order), startIso, endIso, floor: null, bayName: null, mechanic: order.mechanicName ?? null }]
  })
  return [...booked, ...unassigned]
}

function byTime(a: PlannerDayListRow, b: PlannerDayListRow): number {
  return Date.parse(a.startIso) - Date.parse(b.startIso) || (a.bayName ?? '').localeCompare(b.bayName ?? '')
}

/** By mechanic: names A to Z, orders without a mechanic last, each block in time order. */
function byMechanic(a: PlannerDayListRow, b: PlannerDayListRow): number {
  const missing = Number(!a.mechanic) - Number(!b.mechanic)
  return missing || (a.mechanic ?? '').localeCompare(b.mechanic ?? '') || byTime(a, b)
}

export function sortPlannerDayList(rows: PlannerDayListRow[], sort: PlannerDayListSort): PlannerDayListRow[] {
  return [...rows].sort(sort === 'mechanic' ? byMechanic : byTime)
}

/** `HH:mm`, with the date in front when the instant is not on the listed day. */
export function formatDayListTime(iso: string, date: string, timezone: string): string {
  const time = formatTimeInZone(iso, timezone) ?? ''
  return formatLocalDateInZone(new Date(iso), timezone) === date
    ? time
    : `${formatDateShort(iso, { timeZone: timezone })} ${time}`
}
