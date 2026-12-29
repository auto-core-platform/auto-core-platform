import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { isWorkshopTechAssignableStatus } from '@/features/actions/action-role-predicates'
import type { PlannerBooking, WorkshopResourcesResponse } from '@/api/workshop'
import {
  buildPlannerMechanicOptions,
  type PlannerMechanicOption,
} from '@/features/workshop/planner/planner-mechanic-availability'
import { findMechanicOverlap } from '@/features/workshop/planner/planner-mechanic-check'
import type { PlannerMechanicContextValue } from './planner-mechanic-context'

/** Active plannable employees of the workshop with absence and load for a booking slot on a local date, for the booking menu and the drop question. */
export function buildContextMechanicOptions(
  resources: WorkshopResourcesResponse | undefined,
  context: PlannerMechanicContextValue,
  date: string,
  slot: { startAt: string; endAt: string },
) {
  return buildPlannerMechanicOptions({
    mechanics: (resources?.mechanics ?? [])
      .filter((mechanic) => mechanic.isActive)
      .map(({ id, name }) => ({ id, name })),
    bookings: context.bookings,
    employeesAway: context.employeesAway,
    openings: context.openings,
    holidays: context.holidays,
    timezone: context.timezone,
    date,
    slot,
  })
}

export type PlannerCardMechanicOption = PlannerMechanicOption & {
  /** Another order of the mechanic during the slot of this booking; null when free at that time. */
  busy: PlannerBooking | null
}

const listRank = (option: PlannerCardMechanicOption) => (option.away ? 2 : option.busy ? 1 : 0)

/** Card menu list (AUT-4124): mechanics free during the booking's slot first, then booked ones, then absent ones. */
export function rankBySlot(
  options: PlannerMechanicOption[],
  bookings: PlannerBooking[],
  booking: PlannerBooking,
): PlannerCardMechanicOption[] {
  const slot = { startAt: booking.scheduledStartAt, endAt: booking.scheduledEndAt, ignoreOrderId: booking.orderId }
  return options
    .map((option) => {
      const other = findMechanicOverlap(bookings, option.id, slot)
      return { ...option, busy: bookings.find((row) => row.orderNumber === other) ?? null }
    })
    .sort((a, b) => listRank(a) - listRank(b))
}

/** Whether the user may change the mechanic of a booking with this status (card menu and drop question). */
export function useCanAssignPlannerMechanic(status: string | undefined): boolean {
  const access = useAccess()
  return (
    can(access, 'workshop.board.assign') &&
    can(access, 'workshop.board.read') &&
    !!status &&
    isWorkshopTechAssignableStatus(status)
  )
}
