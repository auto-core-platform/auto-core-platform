import type { components } from '@/api/generated/openapi'
import type { PlannerBooking } from '@/api/workshop'
import { extendBaseIso, storedWindow } from '@/components/workshop/planner/planner-extend'
import type { PlannerDropOutcome } from './planner-drop-plan'
import { outsideOpeningHours } from './planner-hours'
import { findMechanicAwayInWindow, findMechanicOverlap } from './planner-mechanic-check'
import { formatLocalDate } from './planner-time'

export type DurationCheckData = {
  bookings: PlannerBooking[]
  employeesAway: components['schemas']['PlannerEmployeeAwayDto'][]
  openings: components['schemas']['WorkshopOpeningHourDto'][]
  holidays: components['schemas']['PlannerHolidayDto'][]
}

/**
 * What a new end should do: the same questions as a drag (outside hours, absent or booked mechanic), asked for the
 * added time only, so a shorter window never asks.
 */
export function planDurationChange(
  booking: PlannerBooking,
  endIso: string,
  data: DurationCheckData,
  timezone: string,
  now: Date = new Date(),
): PlannerDropOutcome {
  const { startIso } = storedWindow(booking)
  const request = {
    orderId: booking.orderId,
    bayId: booking.bayId,
    startIso,
    durationMs: Date.parse(endIso) - Date.parse(startIso),
  }
  const addedFrom = extendBaseIso(booking, now)
  if (Date.parse(endIso) <= Date.parse(addedFrom)) return { kind: 'move', request }

  const added = { startAt: addedFrom, endAt: endIso, timezone }
  const mechanicId = booking.mechanicId
  const away = findMechanicAwayInWindow(data.employeesAway, mechanicId, added)
  const overlapOrderNumber = findMechanicOverlap(data.bookings, mechanicId, {
    ...added,
    ignoreOrderId: booking.orderId,
  })
  const addedDate = formatLocalDate(new Date(addedFrom), timezone)
  const conflict =
    mechanicId && (away || overlapOrderNumber)
      ? {
          ...request,
          orderNumber: booking.orderNumber,
          mechanicId,
          status: booking.status,
          mechanicName: booking.mechanicName ?? away?.name ?? '',
          date: away && away.startOn > addedDate ? away.startOn : addedDate,
          away,
          overlapOrderNumber,
          durationChange: true,
        }
      : undefined

  // Only the new end is checked: a start outside the hours is not caused by this change.
  const end = new Date(endIso)
  const hours = outsideOpeningHours(new Date(end.getTime() - 60_000), end, data.openings, data.holidays, timezone)
  if (hours) return { kind: 'outsideHours', pending: { request, startAt: new Date(startIso), endAt: end, hours, conflict } }
  return conflict ? { kind: 'conflict', conflict } : { kind: 'move', request }
}
