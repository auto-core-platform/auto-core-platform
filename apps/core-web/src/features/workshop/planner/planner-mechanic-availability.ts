import type { components } from '@/api/generated/openapi'
import { leaveWindowOnDate } from './planner-away'
import { buildDayWindow, getEffectiveHours } from './planner-hours'
import { findMechanicAway } from './planner-mechanic-check'
import { addLocalDays, formatLocalDate, localDateRangeToUtc } from './planner-time'

type PlannerEmployeeAway = components['schemas']['PlannerEmployeeAwayDto']
type PlannerBookingLike = {
  orderId: string
  mechanicId?: string | null
  scheduledStartAt: string
  scheduledEndAt: string
}

export type PlannerMechanicOption = {
  id: string
  name: string
  away: boolean
  orderCount: number
  /** Minutes still free within opening hours; null when the day has no opening hours. */
  remainingMinutes: number | null
}

type Interval = { start: number; end: number }

function mergedMinutes(intervals: Interval[]): number {
  const sorted = [...intervals].sort((a, b) => a.start - b.start)
  let total = 0
  let cursor = -Infinity
  for (const { start, end } of sorted) {
    const from = Math.max(start, cursor)
    if (end > from) total += end - from
    cursor = Math.max(cursor, end)
  }
  return total / 60000
}

/**
 * Mechanics selectable for a booking, with the minutes they still have free on its day. `away` means absent during
 * the booking's `slot` (a half-day leave only blocks its half); leave time also counts as not free.
 */
export function buildPlannerMechanicOptions(input: {
  mechanics: Array<{ id: string; name: string }>
  bookings: PlannerBookingLike[]
  employeesAway: PlannerEmployeeAway[]
  openings: components['schemas']['WorkshopOpeningHourDto'][]
  holidays: components['schemas']['PlannerHolidayDto'][]
  timezone: string
  date: string
  slot: { startAt: string; endAt: string }
}): PlannerMechanicOption[] {
  const { mechanics, bookings, employeesAway, openings, holidays, timezone, date, slot } = input
  const hours = getEffectiveHours(date, openings, holidays)
  const open = !hours.isClosed && !!hours.openTime && !!hours.closeTime
  const window = buildDayWindow(hours, timezone, date)
  const windowStart = window.start.getTime()
  const windowEnd = window.end.getTime()
  const day = localDateRangeToUtc(date, addLocalDays(date, 1), timezone)
  const clamp = ({ start, end }: Interval): Interval => ({
    start: Math.max(start, windowStart),
    end: Math.min(end, windowEnd),
  })

  return mechanics.map((mechanic) => {
    const away = findMechanicAway(employeesAway, mechanic.id, date, { ...slot, timezone }) !== null
    const leave = employeesAway
      .filter((row) => row.employeeId === mechanic.id && row.startOn <= date && row.endOn >= date)
      .map((row) => leaveWindowOnDate(row.dayPart, date, Date.parse(day.from), Date.parse(day.to), timezone))
    const own = bookings.filter(
      (booking) =>
        booking.mechanicId === mechanic.id &&
        formatLocalDate(new Date(booking.scheduledStartAt), timezone) === date,
    )
    const busy = mergedMinutes(
      [
        ...leave,
        ...own.map((booking) => ({
          start: new Date(booking.scheduledStartAt).getTime(),
          end: new Date(booking.scheduledEndAt).getTime(),
        })),
      ].map(clamp),
    )
    return {
      id: mechanic.id,
      name: mechanic.name,
      away,
      orderCount: own.length,
      remainingMinutes: open ? Math.max(0, (windowEnd - windowStart) / 60000 - busy) : null,
    }
  })
}
