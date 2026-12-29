import type { components } from '@/api/generated/openapi'
import type { PlannerViewMode } from '@/components/workshop/planner/PlannerViewToggle'
import type { PlannerRowMode } from './planner-view-mode'

type PlannerOnlineRequest = components['schemas']['PlannerOnlineRequestDto']

/** Requests the grid cannot draw: the mechanic rows have no bay, and a bay may have no row (AUT-3812). */
export function onlineRequestsOutsideGrid(
  requests: PlannerOnlineRequest[],
  bays: ReadonlyArray<{ id: string }>,
  { viewMode, rowMode }: { viewMode: PlannerViewMode; rowMode: PlannerRowMode },
): PlannerOnlineRequest[] {
  // The row mode only applies to the week view.
  if (viewMode === 'week' && rowMode === 'mechanic') return requests
  return requests.filter((request) => !bays.some((bay) => bay.id === request.bayId))
}
