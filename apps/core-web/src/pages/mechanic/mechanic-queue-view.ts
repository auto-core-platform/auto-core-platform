import { formatVehicleLabel } from '@/features/vehicle-incomplete/vehicle-incomplete'
import type { MechanicQueueItem } from '@/api/mechanic'
import { matchesSearchFields } from '@/lib/search-normalize'
import { getErrorStatus } from '@/lib/error-utils'

export function filterMechanicQueue(items: MechanicQueueItem[], search: string): MechanicQueueItem[] {
  if (!search.trim()) return items

  return items.filter((item) =>
    matchesSearchFields(
      [item.taskTitle, item.orderNumber, item.vehicle.plate ?? '', formatVehicleLabel(item.vehicle)],
      search,
    ),
  )
}

export type MechanicQueueView =
  | 'loading'
  | 'identity-error'
  | 'load-error'
  | 'no-results'
  | 'empty'
  | 'list'

type MechanicQueueViewInput = {
  isLoading: boolean
  queueError: unknown | null
  itemCount: number
  hasSearch: boolean
}

export function getMechanicQueueView({
  isLoading,
  queueError,
  itemCount,
  hasSearch,
}: MechanicQueueViewInput): MechanicQueueView {
  if (isLoading) return 'loading'
  const queueErrorStatus = queueError ? getErrorStatus(queueError) : null
  if (queueErrorStatus === 404) return 'identity-error'
  if (queueError !== null) return 'load-error'
  if (itemCount === 0 && hasSearch) return 'no-results'
  if (itemCount === 0) return 'empty'
  return 'list'
}

export type MechanicQueuePartsReadiness = { kind: 'none' } | { kind: 'ready'; toteCode: string | null } | { kind: 'open'; count: number }

/** Cancelled lines are ignored. Open = flagged as blocking completion by the API (same rule as the task) and not yet laid out (STAGED/CONSUMED = ready). */
export function getMechanicQueuePartsReadiness(item: MechanicQueueItem): MechanicQueuePartsReadiness {
  const lines = item.partLines.filter((line) => line.partExecutionStatus !== 'CANCELLED')
  if (lines.length === 0) return { kind: 'none' }
  const count = lines.filter(
    (line) => line.blocksCompletion && line.partExecutionStatus !== 'STAGED' && line.partExecutionStatus !== 'CONSUMED',
  ).length
  if (count > 0) return { kind: 'open', count }
  // The tote only matters while something still lies in it.
  const staged = lines.some((line) => line.partExecutionStatus === 'STAGED')
  return { kind: 'ready', toteCode: staged ? (item.stagingToteCode ?? null) : null }
}
