import * as React from 'react'
import type { PlannerBooking } from '@/api/workshop'
import type { Access } from '@/access/access'
import { canManageWorkshopTasks, canUpdateWorkshopOrder } from '@/features/actions/action-role-predicates'

/** Opens "Termin absagen" for a card. Without a provider the entry is hidden. */
export const PlannerCancelAppointmentContext = React.createContext<
  ((booking: PlannerBooking, noShow: boolean) => void) | undefined
>(undefined)

/** Only an appointment nobody accepted yet is called off here (AUT-4148); the server re-checks every rule. */
export function isUnacceptedAppointment(booking: PlannerBooking): boolean {
  return booking.occupancyKind === 'BOOKING' && booking.status === 'SCHEDULED' && Boolean(booking.customer)
}

export function canCancelAppointments(access: Access): boolean {
  return canUpdateWorkshopOrder(access) && canManageWorkshopTasks(access)
}
