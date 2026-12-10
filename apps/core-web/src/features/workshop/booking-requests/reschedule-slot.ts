import type { AcceptBookingRequestPayload, BookingRequestItem } from '@/api/online-booking'

/** A free slot the advisor picked instead of the reserved one (AUT-1887). */
export type RescheduleSlot = { bayId: string; startAt: string; endAt: string }

/** Request body of an accept: the chosen customer and, when picked, the other slot and bay. */
export function buildAcceptPayload(
  customerId: string | null,
  slot: RescheduleSlot | null,
): AcceptBookingRequestPayload | undefined {
  const payload: AcceptBookingRequestPayload = {
    ...(customerId ? { customerId } : {}),
    ...(slot ? { bayId: slot.bayId, scheduledStartAt: slot.startAt, scheduledEndAt: slot.endAt } : {}),
  }
  return Object.keys(payload).length > 0 ? payload : undefined
}

/** The reserved length in hours as typed text ("1", "1,5"), the default duration of the slot search. */
export function requestDurationHours(request: Pick<BookingRequestItem, 'slotStartAt' | 'slotEndAt'>): string {
  const hours = (Date.parse(request.slotEndAt) - Date.parse(request.slotStartAt)) / 3_600_000
  return String(Math.round(hours * 100) / 100).replace('.', ',')
}
