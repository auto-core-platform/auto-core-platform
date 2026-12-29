import type { LoanerBooking, LoanerBookingListResponse } from '@/api/loaner-vehicles'

function isSameDay(value: string | Date, now: Date): boolean {
  return new Date(value).toDateString() === now.toDateString()
}

/** Today's returns and hand-outs that are not already listed as overdue or not picked up, earliest first. */
export function selectDueToday(
  bookings: LoanerBooking[],
  listed: Array<LoanerBookingListResponse | undefined>,
  now: Date,
): { returns: LoanerBooking[]; handOuts: LoanerBooking[] } {
  const listedIds = new Set(listed.flatMap((list) => list?.data ?? []).map((booking) => booking.id))
  const due = (status: LoanerBooking['status'], field: 'plannedFrom' | 'plannedTo') =>
    bookings
      .filter((booking) => booking.status === status && !listedIds.has(booking.id) && isSameDay(booking[field], now))
      .sort((a, b) => new Date(a[field]).getTime() - new Date(b[field]).getTime())
  return { returns: due('HANDED_OVER', 'plannedTo'), handOuts: due('RESERVED', 'plannedFrom') }
}
