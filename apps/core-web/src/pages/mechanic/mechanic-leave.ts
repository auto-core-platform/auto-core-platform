import type { LeaveRequest } from '@/api/hr'

/** A mechanic may cancel an own booking that is still booked and has not started yet (same rule as self-service). */
export function canCancelOwnLeave(booking: Pick<LeaveRequest, 'status' | 'startOn'>, today: string): boolean {
  return booking.status === 'BOOKED' && booking.startOn >= today
}

/** Newest first, so the next booking is on top. */
export function sortLeaveNewestFirst(bookings: readonly LeaveRequest[]): LeaveRequest[] {
  return [...bookings].sort((left, right) => right.startOn.localeCompare(left.startOn))
}
