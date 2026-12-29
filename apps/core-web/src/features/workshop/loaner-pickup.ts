import type { LoanerBooking } from '@/api/loaner-vehicles'
import type { WorkshopOrder } from '@/api/types'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'
import { formatLocalDateInZone } from '@/lib/format/timezone'

export type LoanerPickupOrder = Pick<WorkshopOrder, 'status' | 'loanerBooking' | 'scheduledEndAt' | 'scheduled_end_at'> & {
  pickup_promised_at?: unknown
}

function parse(iso: unknown): Date | null {
  if (typeof iso !== 'string' || !iso) return null
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? null : date
}

const day = (date: Date) => formatLocalDateInZone(date, DEFAULT_TIME_ZONE)

/**
 * When the customer gets the own car back: the promised pickup, else the planned end of the appointment.
 * An appointment that now ends on a later day than the promise wins (the appointment was moved).
 */
export function pickupDueForOrder(order: Omit<LoanerPickupOrder, 'status' | 'loanerBooking'>): Date | null {
  const promised = parse(order.pickup_promised_at)
  const end = parse(order.scheduledEndAt ?? order.scheduled_end_at)
  if (!promised) return end
  return end && day(end) > day(promised) ? end : promised
}

/** The pickup the open loaner of the order does not reach (ISO), or null when there is nothing to adjust. */
export function loanerShortUntil(order: LoanerPickupOrder, now: Date = new Date()): string | null {
  const loaner = order.loanerBooking
  if (loaner?.status !== 'RESERVED' && loaner?.status !== 'HANDED_OVER') return null
  if (order.status === 'INVOICED' || order.status === 'CANCELLED') return null
  const due = pickupDueForOrder(order)
  if (!due || due <= now || new Date(loaner.plannedTo) >= due) return null
  return due.toISOString()
}

/** The next booking of the same car that the longer loan would run into (same rule as the API). */
export function findFollowUpBooking(
  bookings: LoanerBooking[],
  loaner: { id: string; loanerVehicleId: string; plannedFrom: string },
  until: string,
): LoanerBooking | undefined {
  return bookings
    .filter(
      (booking) =>
        booking.id !== loaner.id &&
        booking.loanerVehicleId === loaner.loanerVehicleId &&
        (booking.status === 'RESERVED' || booking.status === 'HANDED_OVER') &&
        new Date(booking.plannedFrom) < new Date(until) &&
        new Date(booking.plannedTo) > new Date(loaner.plannedFrom),
    )
    .sort((a, b) => new Date(a.plannedFrom).getTime() - new Date(b.plannedFrom).getTime())[0]
}
