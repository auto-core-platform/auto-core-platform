import type { components } from '@/api/generated/openapi'
import type { PlannerBooking } from '@/api/workshop'
import { addLocalDays, localDateRangeToUtc } from './planner-time'

export type PlannerEmployeeAway = components['schemas']['PlannerEmployeeAwayDto']

export type PlannerAwayDay = { date: string; names: string[] }

/** Away entries per visible date (distinct names, date order); dates without absences are left out. */
export function buildAwayDays(dates: string[], employeesAway: PlannerEmployeeAway[]): PlannerAwayDay[] {
  return dates
    .map((date) => ({
      date,
      names: [
        ...new Set(
          employeesAway
            .filter((away) => away.startOn <= date && away.endOn >= date)
            .map((away) => away.name),
        ),
      ],
    }))
    .filter((day) => day.names.length > 0)
}

/** Key of one order on one visible date, as used by the away context. */
export function awayDayKey(orderId: string, date: string): string {
  return `${orderId}__${date}`
}

/** Order/date keys where the planned mechanic is away on that very date (AUT-2411). */
export function findAffectedOrderDays(
  bookings: PlannerBooking[],
  dates: string[],
  employeesAway: PlannerEmployeeAway[],
  timezone: string,
): Set<string> {
  const affected = new Set<string>()
  for (const date of dates) {
    const awayIds = new Set(
      employeesAway.filter((away) => away.startOn <= date && away.endOn >= date).map((away) => away.employeeId),
    )
    if (awayIds.size === 0) continue
    const range = localDateRangeToUtc(date, addLocalDays(date, 1), timezone)
    const from = Date.parse(range.from)
    const to = Date.parse(range.to)
    for (const booking of bookings) {
      if (
        booking.mechanicId &&
        awayIds.has(booking.mechanicId) &&
        Date.parse(booking.scheduledStartAt) < to &&
        Date.parse(booking.scheduledEndAt) > from
      ) {
        affected.add(awayDayKey(booking.orderId, date))
      }
    }
  }
  return affected
}

/** Order ids planned for a mechanic who is away on a visible date the order touches. */
export function findAffectedOrderIds(
  bookings: PlannerBooking[],
  dates: string[],
  employeesAway: PlannerEmployeeAway[],
  timezone: string,
): Set<string> {
  const ids = new Set<string>()
  for (const key of findAffectedOrderDays(bookings, dates, employeesAway, timezone)) {
    ids.add(key.slice(0, key.lastIndexOf('__')))
  }
  return ids
}
