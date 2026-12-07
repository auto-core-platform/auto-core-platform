import type { PlannerBooking } from '@/api/workshop'

/** Number of overlapping booking pairs (each pair is flagged on both cards, counted once). */
export function countMechanicOverlaps(bookings: PlannerBooking[]): number {
  const pairs = new Set<string>()
  for (const booking of bookings) {
    for (const warning of booking.warnings ?? []) {
      pairs.add([booking.orderId, warning.orderId].sort().join('|'))
    }
  }
  return pairs.size
}

/** Earliest flagged booking, the target of the page-level jump. */
export function firstMechanicOverlap(bookings: PlannerBooking[]): PlannerBooking | null {
  const flagged = bookings.filter((booking) => booking.warnings?.length)
  flagged.sort((a, b) => Date.parse(a.scheduledStartAt) - Date.parse(b.scheduledStartAt))
  return flagged[0] ?? null
}
