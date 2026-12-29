import type { LoanerBooking } from '@/api/loaner-vehicles'
import type { WorkshopOrder } from '@/api/types'

function parse(iso: unknown): Date | null {
  if (typeof iso !== 'string' || !iso) return null
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? null : date
}

export type LoanerOrderSchedule = Pick<WorkshopOrder, 'scheduledStartAt' | 'scheduled_start_at' | 'scheduledEndAt' | 'scheduled_end_at'> & {
  pickup_promised_at?: unknown
}

/** A loan of the order starts with the appointment; a start in the past becomes now. */
export function loanerStartForOrder(order: LoanerOrderSchedule, now: Date): Date {
  const start = parse(order.scheduledStartAt ?? order.scheduled_start_at)
  return start && start > now ? start : now
}

/**
 * When the customer gets the own car back: the promised pickup, else the planned end of the appointment,
 * whichever still lies after the start. The booking proposal and the "ends before pickup" hint share this rule.
 */
export function pickupDueForOrder(order: LoanerOrderSchedule, now: Date): Date | null {
  const from = loanerStartForOrder(order, now)
  const ends = [order.pickup_promised_at, order.scheduledEndAt ?? order.scheduled_end_at]
  return ends.map(parse).find((date): date is Date => date !== null && date > from) ?? null
}

export type LoanerPickupOrder = LoanerOrderSchedule & Pick<WorkshopOrder, 'status' | 'loanerBooking'>

/** The pickup the open loaner of the order does not reach (ISO), or null when there is nothing to adjust. */
export function loanerShortUntil(order: LoanerPickupOrder, now: Date = new Date()): string | null {
  const loaner = order.loanerBooking
  if (loaner?.status !== 'RESERVED' && loaner?.status !== 'HANDED_OVER') return null
  if (order.status === 'INVOICED' || order.status === 'CANCELLED') return null
  const due = pickupDueForOrder(order, now)
  if (!due || new Date(loaner.plannedTo) >= due) return null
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
