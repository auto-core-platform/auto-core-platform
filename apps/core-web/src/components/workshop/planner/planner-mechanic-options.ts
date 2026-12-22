import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { isWorkshopTechAssignableStatus } from '@/features/actions/action-role-predicates'
import type { WorkshopResourcesResponse } from '@/api/workshop'
import { buildPlannerMechanicOptions } from '@/features/workshop/planner/planner-mechanic-availability'
import type { PlannerMechanicContextValue } from './planner-mechanic-context'

/** Active mechanics of the workshop with absence and load for a booking slot on a local date, for the booking menu and the drop question. */
export function buildContextMechanicOptions(
  resources: WorkshopResourcesResponse | undefined,
  context: PlannerMechanicContextValue,
  date: string,
  slot: { startAt: string; endAt: string },
) {
  return buildPlannerMechanicOptions({
    mechanics: (resources?.mechanics ?? [])
      .filter((mechanic) => mechanic.isActive && mechanic.role === 'MECHANIC')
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
