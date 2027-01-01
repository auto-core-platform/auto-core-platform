import type { PlannerBooking } from '@/api/workshop'
import { MY_ORDERS_ADVISOR_FILTER_VALUE, NO_ADVISOR_FILTER_VALUE } from '@/api/workshop-order-filters'
import { addLocalDays, localDateRangeToUtc } from './planner-time'

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/** The `advisor` URL parameter; anything the API would refuse counts as no filter. */
export function parsePlannerAdvisor(value: string | null): string | undefined {
  if (!value) return undefined
  const known = value === MY_ORDERS_ADVISOR_FILTER_VALUE || value === NO_ADVISOR_FILTER_VALUE || UUID.test(value)
  return known ? value : undefined
}

/** Orders both filters let stand out; `null` is a filter that is off, an empty set one without a match. */
export function intersectFocus(a: ReadonlySet<string> | null, b: ReadonlySet<string> | null): ReadonlySet<string> | null {
  if (!a || !b) return a ?? b
  return new Set([...a].filter((id) => b.has(id)))
}

/** How many of the focused appointments touch the days on screen. */
export function countFocusedBookings(
  bookings: PlannerBooking[],
  focused: ReadonlySet<string>,
  dates: string[],
  timezone: string,
): number {
  const ranges = dates.map((date) => {
    const { from, to } = localDateRangeToUtc(date, addLocalDays(date, 1), timezone)
    return { from: Date.parse(from), to: Date.parse(to) }
  })
  return bookings.filter((booking) => {
    if (!focused.has(booking.orderId)) return false
    const start = Date.parse(booking.scheduledStartAt)
    const end = Date.parse(booking.scheduledEndAt)
    return ranges.some((range) => start < range.to && end > range.from)
  }).length
}
