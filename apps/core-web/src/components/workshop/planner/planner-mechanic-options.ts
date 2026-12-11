import type { WorkshopResourcesResponse } from '@/api/workshop'
import { buildPlannerMechanicOptions } from '@/features/workshop/planner/planner-mechanic-availability'
import type { PlannerMechanicContextValue } from './planner-mechanic-context'

/** Active mechanics of the workshop with absence and load on a local date, for the booking menu and the drop question. */
export function buildContextMechanicOptions(
  resources: WorkshopResourcesResponse | undefined,
  context: PlannerMechanicContextValue,
  date: string,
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
  })
}
