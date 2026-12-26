import { addLocalDays, formatLocalDateInZone, formatTimeInZone, localDateRangeToUtc } from '@/lib/format'
import type { LeavePlannedOrder } from '@/api/hr'
import type { PlannerBooking } from '@/api/workshop'

/** Planner API accepts at most 8 days per request; 7-day windows, capped at 8 windows. */
const WINDOW_DAYS = 7
const MAX_WINDOWS = 8
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

export type PlannedOrderConflict = {
  orderId: string
  orderNumber: string
  /** Local date of the booking start (YYYY-MM-DD). */
  date: string
  /** Local wall-clock start (HH:mm). */
  time: string
  /** Local end date, only when the order ends on a later day than it starts. */
  endDate: string | null
  /** Site name, only for an order that is not at the caller's active site. */
  otherSiteName: string | null
}

export function isLeaveRange(startOn: string, endOn: string): boolean {
  return ISO_DATE.test(startOn) && ISO_DATE.test(endOn) && endOn >= startOn
}

/** Server orders as local dates and times; the server already filtered and sorted them. */
export function toPlannedOrderConflicts(orders: LeavePlannedOrder[], timezone: string): PlannedOrderConflict[] {
  return orders.map((order) => {
    const date = formatLocalDateInZone(new Date(order.scheduledStartAt), timezone)
    const endDate = order.scheduledEndAt ? formatLocalDateInZone(new Date(order.scheduledEndAt), timezone) : date
    return {
      orderId: order.orderId,
      orderNumber: order.orderNumber,
      date,
      time: formatTimeInZone(order.scheduledStartAt, timezone) ?? '',
      endDate: endDate === date ? null : endDate,
      otherSiteName: order.otherSite ? order.siteName : null,
    }
  })
}

// The open-requests list (AUT-3087) still reads the active site's planner; the booking and edit dialogs ask the server.
type PlannerStartConflict = Pick<PlannedOrderConflict, 'orderId' | 'orderNumber' | 'date' | 'time'> & { mechanicName: string }

/** UTC windows covering startOn..endOn (inclusive local dates); empty for an invalid range. */
export function buildLeavePlannerWindows(
  startOn: string,
  endOn: string,
  timezone: string,
): Array<{ from: string; to: string }> {
  if (!ISO_DATE.test(startOn) || !ISO_DATE.test(endOn) || endOn < startOn) return []
  const windows: Array<{ from: string; to: string }> = []
  for (let cursor = startOn; cursor <= endOn && windows.length < MAX_WINDOWS; cursor = addLocalDays(cursor, WINDOW_DAYS)) {
    const lastDay = addLocalDays(cursor, WINDOW_DAYS - 1)
    const exclusiveEnd = addLocalDays(lastDay < endOn ? lastDay : endOn, 1)
    windows.push(localDateRangeToUtc(cursor, exclusiveEnd, timezone))
  }
  return windows
}

/** Open orders of one mechanic starting within the leave range, earliest first, one entry per order. */
export function findPlannedOrderConflicts(
  bookings: PlannerBooking[],
  employeeId: string,
  startOn: string,
  endOn: string,
  timezone: string,
): PlannerStartConflict[] {
  const seen = new Set<string>()
  const conflicts: PlannerStartConflict[] = []
  for (const booking of bookings) {
    if (booking.mechanicId !== employeeId || booking.occupancyKind !== 'BOOKING' || seen.has(booking.orderId)) continue
    const start = new Date(booking.scheduledStartAt)
    const date = formatLocalDateInZone(start, timezone)
    if (date < startOn || date > endOn) continue
    seen.add(booking.orderId)
    conflicts.push({
      orderId: booking.orderId,
      orderNumber: booking.orderNumber,
      mechanicName: booking.mechanicName ?? '',
      date,
      time: formatTimeInZone(booking.scheduledStartAt, timezone) ?? '',
    })
  }
  return conflicts.sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`))
}

export function plannerLinkForDate(date: string): string {
  return `/workshop/planner?date=${date}`
}
