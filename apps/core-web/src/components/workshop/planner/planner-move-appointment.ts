import * as React from 'react'
import type { PlannerBooking } from '@/api/workshop'
import type { MoveAppointmentTarget } from '@/features/workshop/reschedule/move-appointment'

/** Opens "Termin verschieben" for a card. Without a provider the menu entry is hidden. */
export const PlannerMoveAppointmentContext = React.createContext<
  ((booking: PlannerBooking, timezone: string) => void) | undefined
>(undefined)

/** Planned and checked-in customer appointments move; a running order keeps its start. */
export function isMovableBooking(booking: PlannerBooking): boolean {
  return booking.occupancyKind === 'BOOKING' && (booking.status === 'SCHEDULED' || booking.status === 'INTAKE')
}

export function plannerMoveTarget(booking: PlannerBooking): MoveAppointmentTarget {
  return {
    orderId: booking.orderId,
    orderNumber: booking.orderNumber,
    status: booking.status,
    bayId: booking.bayId,
    mechanicId: booking.mechanicId ?? null,
    mechanicName: booking.mechanicName ?? null,
    startIso: booking.scheduledStartAt,
    endIso: booking.scheduledEndAt,
    customerName: booking.customer?.displayName ?? null,
    bring: {
      bringAt: booking.bringAt ?? '',
      customerWaits: booking.customerWaits ?? false,
      keyDrop: booking.keyDrop ?? false,
    },
  }
}
