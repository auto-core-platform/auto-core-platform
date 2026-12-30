import type { LeaveRequest } from '@/api/hr'
import { canSelfCancelLeaveType } from '@/components/hr/leave-type'

/** A mechanic may cancel an own vacation booking or open request that has not started yet (same rule as self-service). */
export function canCancelOwnLeave(booking: Pick<LeaveRequest, 'status' | 'startOn' | 'leaveType'>, today: string): boolean {
  return (
    canSelfCancelLeaveType(booking.leaveType) &&
    (booking.status === 'BOOKED' || booking.status === 'REQUESTED') &&
    booking.startOn >= today
  )
}

/** Bookings of several leave years in one list, each booking once. */
export function mergeLeaveBookings(...lists: Array<readonly LeaveRequest[] | undefined>): LeaveRequest[] {
  const byId = new Map<string, LeaveRequest>()
  for (const list of lists) for (const booking of list ?? []) byId.set(booking.id, booking)
  return [...byId.values()]
}

/** Newest first, so the next booking is on top. */
export function sortLeaveNewestFirst(bookings: readonly LeaveRequest[]): LeaveRequest[] {
  return [...bookings].sort((left, right) => right.startOn.localeCompare(left.startOn))
}
