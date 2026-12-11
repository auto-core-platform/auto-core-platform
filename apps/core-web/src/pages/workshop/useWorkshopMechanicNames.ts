import { useMemo } from 'react'

import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useWorkshopResources } from '@/api/workshop'

/**
 * Mechanic id to name from the single board-resources request (no per-row lookups). Null when the user may not read
 * the board: the names are unknown then, so the Mechaniker column is left out instead of showing "–" for every row.
 */
export function useWorkshopMechanicNames(): ReadonlyMap<string, string> | null {
  const access = useAccess()
  const resources = useWorkshopResources()
  const allowed = can(access, 'workshop.board.read')
  return useMemo(
    () => (allowed ? new Map((resources.data?.mechanics ?? []).map((mechanic) => [mechanic.id, mechanic.name])) : null),
    [allowed, resources.data],
  )
}
