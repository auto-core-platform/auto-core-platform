import type { AcceptBookingRequestPayload, BookingRequestItem } from '@/api/online-booking'

/** A free slot the advisor picked instead of the reserved one (AUT-1887). */
export type RescheduleSlot = { bayId: string; startAt: string; endAt: string }

/** Request body of an accept: the chosen customer and vehicle and, when picked, the other slot and bay. */
export function withSlot(selection: AcceptBookingRequestPayload, slot: RescheduleSlot | null): AcceptBookingRequestPayload {
  return slot ? { ...selection, bayId: slot.bayId, scheduledStartAt: slot.startAt, scheduledEndAt: slot.endAt } : selection
}

/**
 * The reserved work length in hours as typed text ("1", "1,5"), the default duration of the slot search. The server
 * leaves out the break the window runs over; the search adds it again (AUT-3440).
 */
export function requestDurationHours(request: Pick<BookingRequestItem, 'workMinutes'>): string {
  const hours = request.workMinutes / 60
  return String(Math.round(hours * 100) / 100).replace('.', ',')
}
