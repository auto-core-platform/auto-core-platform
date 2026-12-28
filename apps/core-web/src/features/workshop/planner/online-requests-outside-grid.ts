import type { components } from '@/api/generated/openapi'

type PlannerOnlineRequest = components['schemas']['PlannerOnlineRequestDto']

/** Requests the grid cannot draw: the mechanic rows have no bay, and a bay may have no row (AUT-3812). */
export function onlineRequestsOutsideGrid(
  requests: PlannerOnlineRequest[],
  bays: ReadonlyArray<{ id: string }>,
  hasBayRows: boolean,
): PlannerOnlineRequest[] {
  if (!hasBayRows) return requests
  return requests.filter((request) => !bays.some((bay) => bay.id === request.bayId))
}
