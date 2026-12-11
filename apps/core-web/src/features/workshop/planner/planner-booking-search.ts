import type { PlannerBooking } from '@/api/workshop'

function normalize(value: string | null | undefined): string {
  return (value ?? '').toLowerCase().replace(/[\s-]+/g, '')
}

/** Order ids whose customer, plate or order number contains the query (earliest booking first). */
export function findPlannerBookingMatches(bookings: PlannerBooking[], query: string): PlannerBooking[] {
  const needle = normalize(query)
  if (!needle) return []
  return bookings
    .filter((booking) =>
      [booking.customer?.displayName, booking.vehicle.plate, booking.orderNumber].some((field) =>
        normalize(field).includes(needle),
      ),
    )
    .sort((a, b) => a.scheduledStartAt.localeCompare(b.scheduledStartAt))
}
