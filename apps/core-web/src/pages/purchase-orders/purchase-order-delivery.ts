import type { PurchaseOrder } from '@/api/types'
import { viennaToday } from '@/lib/remaining-days'

const OPEN_DELIVERY_STATUSES = new Set(['SENT', 'PARTIAL'])

/** `YYYY-MM-DD` of the API's calendar-date value (it serializes as UTC midnight), or `''` when not set. */
export function deliveryDayOf(po: Pick<PurchaseOrder, 'expected_delivery_date'>): string {
  return po.expected_delivery_date?.slice(0, 10) ?? ''
}

/**
 * Overdue = sent or partly received and the delivery day lies before today. Same site-day cut-off as the API filter:
 * due today is not overdue yet.
 */
export function isPurchaseOrderOverdue(
  po: Pick<PurchaseOrder, 'status' | 'expected_delivery_date'>,
  now: Date = new Date(),
): boolean {
  const day = deliveryDayOf(po)
  return OPEN_DELIVERY_STATUSES.has(po.status) && day !== '' && day < viennaToday(now)
}

/** Same window the API accepts (years 2000-2100), so a half-typed year never reaches the server. */
export function isPlausibleDeliveryDay(day: string): boolean {
  const year = Number(day.slice(0, 4))
  return year >= 2000 && year <= 2100
}

export type DeliveryDayQuestion = 'beforeOrder' | 'farAhead'

/**
 * AUT-3305: why a delivery day looks mistyped (before the day the order was created, or more than a year ahead), or
 * `null`. The API refuses such a day unless it is confirmed.
 */
export function deliveryDayQuestion(day: string, createdAt: string, now: Date = new Date()): DeliveryDayQuestion | null {
  if (!day) return null
  if (day < viennaToday(new Date(createdAt))) return 'beforeOrder'
  const today = viennaToday(now)
  return day > `${Number(today.slice(0, 4)) + 1}${today.slice(4)}` ? 'farAhead' : null
}
