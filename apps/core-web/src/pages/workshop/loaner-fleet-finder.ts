import type { LoanerBooking, LoanerVehicle } from '@/api/loaner-vehicles'
import type { LoanerPeriod } from './loaner-datetime'
import { toLocalDateTimeInput } from './loaner-datetime'
import { occupancyOf } from './loaner-fleet-occupancy'

export const LOANER_STATE_SEARCH_PARAM = 'state'
export const LOANER_FLEET_STATES = ['free', 'loaned', 'overdue', 'workshop'] as const
export type LoanerFleetState = (typeof LOANER_FLEET_STATES)[number]
export type LoanerQuickPick = 'today' | 'tomorrow' | 'twoDays'

const OPENING_HOUR = 8
const CLOSING_HOUR = 18
const QUARTER_MS = 15 * 60_000
const HOUR_MS = 60 * 60_000
export const WEEK_DAYS = 7

export function parseFleetState(value: string | null): LoanerFleetState | null {
  return LOANER_FLEET_STATES.find((state) => state === value) ?? null
}

function atHour(base: Date, dayOffset: number, hour: number) {
  const date = new Date(base)
  date.setDate(date.getDate() + dayOffset)
  date.setHours(hour, 0, 0, 0)
  return date
}

function nextQuarter(now: Date) {
  return new Date(Math.ceil(now.getTime() / QUARTER_MS) * QUARTER_MS)
}

function toPeriod(from: Date, to: Date): LoanerPeriod {
  return { from: toLocalDateTimeInput(from.toISOString()), to: toLocalDateTimeInput(to.toISOString()) }
}

/** Today and "2 days" start now and end at closing time; tomorrow covers the opening hours. */
export function fleetQuickPeriod(kind: LoanerQuickPick, now: Date = new Date()): LoanerPeriod {
  if (kind === 'tomorrow') return toPeriod(atHour(now, 1, OPENING_HOUR), atHour(now, 1, CLOSING_HOUR))
  const from = nextQuarter(now)
  const to = atHour(from, kind === 'today' ? 0 : 2, CLOSING_HOUR)
  // Less than an hour left today: the loan runs until tomorrow's closing time.
  return toPeriod(from, to.getTime() - from.getTime() < HOUR_MS ? atHour(from, 1, CLOSING_HOUR) : to)
}

/** `invalid` only once both ends are filled in; a half-typed period is just not searched yet. */
export function fleetPeriodPhase(period: LoanerPeriod): 'none' | 'invalid' | 'valid' {
  if (!period.from || !period.to) return 'none'
  return new Date(period.from) < new Date(period.to) ? 'valid' : 'invalid'
}

/** Bookable at all: the API rejects workshop, retired and inactive vehicles. */
export function isFleetVehicleBookable(vehicle: Pick<LoanerVehicle, 'status' | 'active'>) {
  return vehicle.active !== false && vehicle.status !== 'MAINTENANCE' && vehicle.status !== 'RETIRED'
}

function isFreeNow(vehicle: LoanerVehicle, bookings: LoanerBooking[], now: Date) {
  if (!isFleetVehicleBookable(vehicle) || vehicle.openOrderNumber || vehicle.status === 'ON_LOAN' || occupancyOf(bookings, vehicle.id, now).current) return false
  return !bookings.some(
    (booking) =>
      booking.loanerVehicleId === vehicle.id &&
      booking.status === 'RESERVED' &&
      new Date(booking.plannedFrom) <= now &&
      new Date(booking.plannedTo) > now,
  )
}

/**
 * The status filter. "Free" means free in the searched period (`freeIds`), without a period free right now;
 * the other states describe the vehicle as it is now.
 */
export function matchesFleetState(
  state: LoanerFleetState,
  vehicle: LoanerVehicle,
  bookings: LoanerBooking[],
  freeIds: ReadonlySet<string> | null,
  now: Date = new Date(),
): boolean {
  if (state === 'free') return freeIds ? freeIds.has(vehicle.id) : isFreeNow(vehicle, bookings, now)
  if (state === 'workshop') return vehicle.status === 'MAINTENANCE'
  const { current, overdueDays } = occupancyOf(bookings, vehicle.id, now)
  return state === 'loaned' ? current !== null : overdueDays > 0
}

/** Vehicles that are free in the period first; each group keeps its order. */
export function sortFreeFirst<T extends { id: string }>(rows: T[], freeIds: ReadonlySet<string>): T[] {
  return [...rows.filter((row) => freeIds.has(row.id)), ...rows.filter((row) => !freeIds.has(row.id))]
}

/** Seven days from the start of the searched period, else from today. */
export function weekDays(periodFrom: string, now: Date = new Date()): Date[] {
  const start = periodFrom ? new Date(periodFrom) : now
  return Array.from({ length: WEEK_DAYS }, (_, offset) => atHour(start, offset, 0))
}

/** The bookable hours of one day (from now for today), or null when the day is over. */
export function dayPeriod(day: Date, now: Date = new Date()): LoanerPeriod | null {
  const opening = atHour(day, 0, OPENING_HOUR)
  const closing = atHour(day, 0, CLOSING_HOUR)
  const from = opening > now ? opening : nextQuarter(now)
  return from < closing ? toPeriod(from, closing) : null
}

export type WeekBar = {
  booking: LoanerBooking
  /** First and last day (index into the week) the bar covers. */
  first: number
  last: number
  overdue: boolean
}

/** Indexes of the days a period touches; without an end it runs through the rest of the week. */
function coveredDays(from: Date, to: Date | null, days: Date[]): number[] {
  return days.flatMap((day, index) => (from < atHour(day, 1, 0) && (to === null || to > day) ? [index] : []))
}

export type WeekOrderBar = { orderNumber: string; first: number; last: number }

/** AUT-3996: one bar per open workshop order that keeps the vehicle away on a day of the week. */
export function weekOrderBars(vehicle: Pick<LoanerVehicle, 'openOrderPeriods'>, days: Date[]): WeekOrderBar[] {
  return (vehicle.openOrderPeriods ?? []).flatMap((period) => {
    const covered = coveredDays(new Date(period.from), period.to ? new Date(period.to) : null, days)
    if (covered.length === 0) return []
    return [{ orderNumber: period.orderNumber, first: covered[0], last: covered[covered.length - 1] }]
  })
}

function weekBar(booking: LoanerBooking, days: Date[], now: Date): WeekBar | null {
  const overdue = booking.status === 'HANDED_OVER' && new Date(booking.plannedTo) <= now
  const from = new Date(booking.plannedFrom)
  // An overdue car has no known return: it blocks every day, like the booking check does.
  const to = overdue ? null : new Date(booking.plannedTo)
  const covered = coveredDays(from, to, days)
  if (covered.length === 0) return null
  return { booking, first: covered[0], last: covered[covered.length - 1], overdue }
}

/** One bar per reserved or handed-over booking of the vehicle that touches the week, earliest first. */
export function weekBars(bookings: LoanerBooking[], vehicleId: string, days: Date[], now: Date = new Date()): WeekBar[] {
  return bookings
    .filter(
      (booking) =>
        booking.loanerVehicleId === vehicleId && (booking.status === 'RESERVED' || booking.status === 'HANDED_OVER'),
    )
    .flatMap((booking) => weekBar(booking, days, now) ?? [])
    .sort((a, b) => a.first - b.first)
}
