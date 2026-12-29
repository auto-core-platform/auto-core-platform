import type { components } from '@/api/generated/openapi'
import type { PlannerBooking } from '@/api/workshop'
import { leaveWindowOnDate } from './planner-away'
import { addLocalDays, eachLocalDateInRange, formatLocalDate, localDateRangeToUtc } from './planner-time'
import { findOverlappingBooking } from './usePlannerScheduledOrder'
import type { SeenSlot } from './planner-schedule-changed'

type PlannerEmployeeAway = components['schemas']['PlannerEmployeeAwayDto']

/** Absence record of the mechanic on a local date (or overlapping `window`), shared by create sheet and drag & drop. */
export function findMechanicAway(
  employeesAway: PlannerEmployeeAway[],
  mechanicId: string | null | undefined,
  date: string | null,
  window?: { startAt: string; endAt: string; timezone: string },
): PlannerEmployeeAway | null {
  if (!mechanicId || !date) return null
  const matching = employeesAway.filter(
    (away) => away.employeeId === mechanicId && away.startOn <= date && away.endOn >= date,
  )
  if (matching.length === 0) return null
  if (!window || !window.startAt || !window.endAt) return matching[0]
  const range = localDateRangeToUtc(date, addLocalDays(date, 1), window.timezone)
  const dayFrom = Date.parse(range.from)
  const dayTo = Date.parse(range.to)
  const startMs = Date.parse(window.startAt)
  const endMs = Date.parse(window.endAt)
  return (
    matching.find((away) => {
      const win = leaveWindowOnDate(away.dayPart, date, dayFrom, dayTo, window.timezone)
      return startMs < win.end && endMs > win.start
    }) ?? null
  )
}

/** First absence of the mechanic that overlaps the window on any of its local days; an open end checks the start day. */
export function findMechanicAwayInWindow(
  employeesAway: PlannerEmployeeAway[],
  mechanicId: string | null | undefined,
  window: { startAt: string; endAt: string; timezone: string },
): PlannerEmployeeAway | null {
  const { startAt, endAt, timezone } = window
  const own = employeesAway.filter((away) => away.employeeId === mechanicId)
  if (!startAt || own.length === 0) return null
  const first = formatLocalDate(new Date(startAt), timezone)
  const last = endAt && new Date(endAt) > new Date(startAt) ? formatLocalDate(new Date(new Date(endAt).getTime() - 1), timezone) : first
  for (const date of eachLocalDateInRange(first, addLocalDays(last, 1))) {
    const away = findMechanicAway(own, mechanicId, date, window)
    if (away) return away
  }
  return null
}

/** Order number of another booking of the mechanic that overlaps the window, shared by the create sheet and drag & drop. */
export function findMechanicOverlap(
  bookings: PlannerBooking[],
  mechanicId: string | null | undefined,
  window: { startAt: string; endAt: string; ignoreOrderId?: string },
): string | null {
  if (!mechanicId || !window.startAt || !window.endAt) return null
  return findOverlappingBooking(bookings, window, (b) => b.mechanicId === mechanicId)
}

export type PlannerMoveMechanicConflict = {
  orderId: string
  orderNumber: string
  bayId: string
  startIso: string
  durationMs: number
  mechanicId: string
  status: string
  mechanicName: string
  /** Local date the booking lands on. */
  date: string
  away: PlannerEmployeeAway | null
  overlapOrderNumber: string | null
  /** Asked for a new end rather than a move: the dialog words it that way. */
  durationChange?: boolean
  /** The appointment at drop time (AUT-4121). */
  seen?: SeenSlot
}

/** Conflicts of the booking's assigned mechanic at a drop target; null when the move is fine. */
export function checkPlannerMoveMechanic(
  booking: PlannerBooking,
  request: { bayId: string; startIso: string; durationMs: number },
  bookings: PlannerBooking[],
  employeesAway: PlannerEmployeeAway[],
  timezone: string,
): PlannerMoveMechanicConflict | null {
  const mechanicId = booking.mechanicId
  if (!mechanicId) return null
  const date = formatLocalDate(new Date(request.startIso), timezone)
  const endIso = new Date(new Date(request.startIso).getTime() + request.durationMs).toISOString()
  const away = findMechanicAway(employeesAway, mechanicId, date, {
    startAt: request.startIso,
    endAt: endIso,
    timezone,
  })
  const overlapOrderNumber = findMechanicOverlap(bookings, mechanicId, {
    startAt: request.startIso,
    endAt: endIso,
    ignoreOrderId: booking.orderId,
  })
  if (!away && !overlapOrderNumber) return null
  return {
    orderId: booking.orderId,
    orderNumber: booking.orderNumber,
    bayId: request.bayId,
    startIso: request.startIso,
    durationMs: request.durationMs,
    mechanicId,
    status: booking.status,
    mechanicName: booking.mechanicName ?? away?.name ?? '',
    date,
    away,
    overlapOrderNumber,
  }
}
