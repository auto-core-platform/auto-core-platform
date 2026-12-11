import { useMemo } from 'react'

import { useWorkshopResources } from '@/api/workshop'

/** Mechanic id to name from the single board-resources request (no per-row lookups). */
export function useWorkshopMechanicNames(): ReadonlyMap<string, string> {
  const resources = useWorkshopResources()
  return useMemo(
    () => new Map((resources.data?.mechanics ?? []).map((mechanic) => [mechanic.id, mechanic.name])),
    [resources.data],
  )
}
