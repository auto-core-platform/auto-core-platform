import { formatLocalDateInZone, formatTimeInZone } from '@/lib/format'
import type { LeavePlannedOrder } from '@/api/hr'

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

export function plannerLinkForDate(date: string): string {
  return `/workshop/planner?date=${date}`
}
