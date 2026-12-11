import type { PlannerBooking } from '@/api/workshop'
import { getEffectiveHours } from './planner-hours'
import { isPastPlannerDate, isStartInPast } from './planner-past'
import { localWallClockOnDate } from './planner-time'
import { checkPlannerMoveMechanic, type PlannerMoveMechanicConflict } from './planner-mechanic-check'
import type { components } from '@/api/generated/openapi'

type WorkshopOpeningHour = components['schemas']['WorkshopOpeningHourDto']
type PlannerHoliday = components['schemas']['PlannerHolidayDto']
type PlannerEmployeeAway = components['schemas']['PlannerEmployeeAwayDto']

export type PlannerRescheduleRequest = {
  orderId: string
  bayId: string
  startIso: string
  durationMs: number
}

export function plannerBookingDurationMs(booking: PlannerBooking): number {
  return (
    new Date(booking.scheduledEndAt).getTime() - new Date(booking.scheduledStartAt).getTime()
  )
}

export function isPlannerDragReschedulable(booking: PlannerBooking | undefined): booking is PlannerBooking {
  return !!booking && booking.status === 'SCHEDULED'
}

export function buildDaySlotReschedule(
  booking: PlannerBooking,
  bayId: string,
  startIso: string,
): PlannerRescheduleRequest {
  return {
    orderId: booking.orderId,
    bayId,
    startIso,
    durationMs: plannerBookingDurationMs(booking),
  }
}

export function resolveWeekSlotStartIso(
  booking: PlannerBooking,
  weekDate: string,
  timezone: string,
): string {
  // Always keep the wall-clock time: never snap the start to 00:00 (AUT-2061).
  const preservedStart = localWallClockOnDate(
    new Date(booking.scheduledStartAt),
    weekDate,
    timezone,
  )
  return preservedStart.toISOString()
}

const WEEK_SLOT_ID = /^planner-week-slot-(.+)__(\d{4}-\d{2}-\d{2})$/

/** Local date of a week-grid drop target when that day is closed (weekday or holiday), else null. */
export function plannerClosedWeekDropDate(
  overId: string,
  openings: WorkshopOpeningHour[],
  holidays: PlannerHoliday[],
): string | null {
  const date = overId.match(WEEK_SLOT_ID)?.[2]
  if (!date) return null
  return getEffectiveHours(date, openings, holidays).isClosed ? date : null
}

export function resolvePlannerDragReschedule(
  booking: PlannerBooking,
  overId: string,
  openings: WorkshopOpeningHour[],
  holidays: PlannerHoliday[],
  timezone: string,
  now: Date = new Date(),
): PlannerRescheduleRequest | null {
  if (!isPlannerDragReschedulable(booking)) return null

  const slotMatch = overId.match(/^planner-slot-(.+)__(.+)$/)
  if (slotMatch) {
    const [, bayId, startIso] = slotMatch
    if (bayId && startIso) {
      if (isStartInPast(startIso, now)) return null
      return buildDaySlotReschedule(booking, bayId, startIso)
    }
  }

  const weekMatch = overId.match(WEEK_SLOT_ID)
  if (weekMatch) {
    const [, bayId, date] = weekMatch
    if (bayId && date) {
      if (isPastPlannerDate(date, now, timezone)) return null
      return buildWeekSlotReschedule(booking, bayId, date, openings, holidays, timezone)
    }
  }

  return null
}

export function buildWeekSlotReschedule(
  booking: PlannerBooking,
  bayId: string,
  weekDate: string,
  openings: WorkshopOpeningHour[],
  holidays: PlannerHoliday[],
  timezone: string,
): PlannerRescheduleRequest | null {
  if (getEffectiveHours(weekDate, openings, holidays).isClosed) return null
  return {
    orderId: booking.orderId,
    bayId,
    startIso: resolveWeekSlotStartIso(booking, weekDate, timezone),
    durationMs: plannerBookingDurationMs(booking),
  }
}

export type PlannerDropOutcome =
  | { kind: 'closed'; date: string }
  | { kind: 'conflict'; conflict: PlannerMoveMechanicConflict }
  | { kind: 'move'; request: PlannerRescheduleRequest }

/** What a drop does: closed-day warning, a question about the booking's mechanic, a move, or nothing (null). */
export function resolvePlannerDrop(
  booking: PlannerBooking | undefined,
  overId: string,
  ctx: {
    bookings: PlannerBooking[]
    openings: WorkshopOpeningHour[]
    holidays: PlannerHoliday[]
    employeesAway: PlannerEmployeeAway[]
    timezone: string
    now?: Date
  },
): PlannerDropOutcome | null {
  if (!booking) return null
  const closedDate = plannerClosedWeekDropDate(overId, ctx.openings, ctx.holidays)
  if (closedDate) return { kind: 'closed', date: closedDate }
  const request = resolvePlannerDragReschedule(booking, overId, ctx.openings, ctx.holidays, ctx.timezone, ctx.now)
  if (!request) return null
  const conflict = checkPlannerMoveMechanic(booking, request, ctx.bookings, ctx.employeesAway, ctx.timezone)
  return conflict ? { kind: 'conflict', conflict } : { kind: 'move', request }
}
