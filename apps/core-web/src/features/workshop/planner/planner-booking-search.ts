import type { PlannerBooking } from '@/api/workshop'
import { formatIsoDatePartsLocalized, formatTimeInZone } from '@/lib/format'
import { formatLocalDate } from './planner-time'

function normalize(value: string | null | undefined): string {
  return (value ?? '').toLowerCase().replace(/[\s-]+/g, '')
}

function searchedFields({ customer, vehicle, orderNumber, reportedIssue }: PlannerBooking) {
  return [customer?.displayName, vehicle.plate, orderNumber, `${vehicle.make} ${vehicle.model}`, reportedIssue]
}

/**
 * Loaded bookings whose customer, plate, order number, car or reason contains the query, plus those the server
 * matched on fields the grid does not carry, such as the phone number (earliest booking first).
 */
export function findPlannerBookingMatches(
  bookings: PlannerBooking[],
  query: string,
  serverIds: readonly string[] = [],
): PlannerBooking[] {
  const needle = normalize(query)
  if (!needle) return []
  return bookings
    .filter(
      (booking) =>
        serverIds.includes(booking.orderId) ||
        searchedFields(booking).some((field) => normalize(field).includes(needle)),
    )
    .sort((a, b) => a.scheduledStartAt.localeCompare(b.scheduledStartAt))
}

/** "Di., 12.01., 08:00" in the site timezone; the year only when it is not the current one. */
export function plannerSearchHitTime(iso: string, timeZone: string, language: string, now: Date = new Date()): string {
  const date = formatLocalDate(new Date(iso), timeZone)
  const otherYear = date.slice(0, 4) !== formatLocalDate(now, timeZone).slice(0, 4)
  const day = formatIsoDatePartsLocalized(date, language, {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    ...(otherYear ? { year: 'numeric' } : {}),
  })
  return `${day}, ${formatTimeInZone(iso, timeZone)}`
}
