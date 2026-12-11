import type { components } from '@/api/generated/openapi'
import type { PlannerBooking } from '@/api/workshop'
import { formatLocalDate } from './planner-time'
import { findOverlappingBooking } from './usePlannerScheduledOrder'

type PlannerEmployeeAway = components['schemas']['PlannerEmployeeAwayDto']

/** Absence record of the mechanic on a local date, shared by the create sheet and the drag & drop move. */
export function findMechanicAway(
  employeesAway: PlannerEmployeeAway[],
  mechanicId: string | null | undefined,
  date: string | null,
): PlannerEmployeeAway | null {
  if (!mechanicId || !date) return null
  return (
    employeesAway.find((away) => away.employeeId === mechanicId && away.startOn <= date && away.endOn >= date) ?? null
  )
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
  const away = findMechanicAway(employeesAway, mechanicId, date)
  const overlapOrderNumber = findMechanicOverlap(bookings, mechanicId, {
    startAt: request.startIso,
    endAt: new Date(new Date(request.startIso).getTime() + request.durationMs).toISOString(),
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
