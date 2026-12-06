import type { components } from '@/api/generated/openapi'
import { buildDayWindow, getEffectiveHours } from './planner-hours'
import { formatLocalDate } from './planner-time'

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

/** Mechanics selectable for a booking's day, with absence and the minutes they still have free that day. */
export function buildPlannerMechanicOptions(input: {
  mechanics: Array<{ id: string; name: string }>
  bookings: PlannerBookingLike[]
  employeesAway: PlannerEmployeeAway[]
  openings: components['schemas']['WorkshopOpeningHourDto'][]
  holidays: components['schemas']['PlannerHolidayDto'][]
  timezone: string
  date: string
}): PlannerMechanicOption[] {
  const { mechanics, bookings, employeesAway, openings, holidays, timezone, date } = input
  const hours = getEffectiveHours(date, openings, holidays)
  const open = !hours.isClosed && !!hours.openTime && !!hours.closeTime
  const window = buildDayWindow(hours, timezone, date)
  const windowStart = window.start.getTime()
  const windowEnd = window.end.getTime()

  return mechanics.map((mechanic) => {
    const away = employeesAway.some(
      (row) => row.employeeId === mechanic.id && row.startOn <= date && row.endOn >= date,
    )
    const own = bookings.filter(
      (booking) =>
        booking.mechanicId === mechanic.id &&
        formatLocalDate(new Date(booking.scheduledStartAt), timezone) === date,
    )
    const booked = mergedMinutes(
      own.map((booking) => ({
        start: Math.max(new Date(booking.scheduledStartAt).getTime(), windowStart),
        end: Math.min(new Date(booking.scheduledEndAt).getTime(), windowEnd),
      })),
    )
    return {
      id: mechanic.id,
      name: mechanic.name,
      away,
      orderCount: own.length,
      remainingMinutes: open ? Math.max(0, (windowEnd - windowStart) / 60000 - booked) : null,
    }
  })
}
