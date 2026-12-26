import type { PlannerBooking } from '@/api/workshop'
import { getEffectiveHours } from './planner-hours'
import { isPastPlannerDate, isStartInPast } from './planner-past'
import { localWallClockOnDate } from './planner-time'
import type { components } from '@/api/generated/openapi'

type WorkshopOpeningHour = components['schemas']['WorkshopOpeningHourDto']
type PlannerHoliday = components['schemas']['PlannerHolidayDto']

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

/** Dropping back on the booking's current bay and start (e.g. Space twice with the keyboard) is not a move. */
export function isPlannerRescheduleNoOp(booking: PlannerBooking, request: PlannerRescheduleRequest): boolean {
  return (
    request.bayId === booking.bayId &&
    new Date(request.startIso).getTime() === new Date(booking.scheduledStartAt).getTime()
  )
}

export function isPlannerDragReschedulable(booking: PlannerBooking | undefined): booking is PlannerBooking {
  // A car the customer took along is not on a bay: its next visit moves like a new appointment (AUT-4621).
  return !!booking && (booking.status === 'SCHEDULED' || booking.status === 'INTAKE' || Boolean(booking.carWithCustomer))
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
