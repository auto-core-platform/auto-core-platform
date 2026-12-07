import { useEffect, useSyncExternalStore } from 'react'
import { Link2 } from 'lucide-react'

import { canManageWorkshopTasks } from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'
import { sanitizeActionIdSegment } from './work-order-row-actions'

export type WorkshopPartRequestPaletteEntry = { lineItemId: string; label: string }
export type WorkshopPartRequestPaletteState = { label: string; entries: readonly WorkshopPartRequestPaletteEntry[] }

const EMPTY: WorkshopPartRequestPaletteState = { label: '', entries: [] }
const listeners = new Set<() => void>()
let current = EMPTY

function set(next: WorkshopPartRequestPaletteState) {
  current = next
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** The pick list publishes its open part requests so Cmd+K can open the assign dialog for one of them (AUT-2048). */
export function usePublishWorkshopPartRequests(state: WorkshopPartRequestPaletteState) {
  useEffect(() => {
    set(state)
    return () => set(EMPTY)
  }, [state])
}

export function useWorkshopPartRequestPaletteState(): WorkshopPartRequestPaletteState {
  return useSyncExternalStore(subscribe, () => current, () => EMPTY)
}

export function workshopPartRequestAssignActionId(lineItemId: string): string {
  return `${ENTITY_ACTION_IDS.workshopPartRequestAssign}.${sanitizeActionIdSegment(lineItemId)}`
}

export type WorkshopPartRequestRunContext = { open: (actionId: string) => void }

/** "Artikel zuordnen": pick one open request, then the page opens its catalog search dialog. */
export function createWorkshopPartRequestAssignAction(
  state: WorkshopPartRequestPaletteState,
): EntityActionDefinition<Record<string, never>, WorkshopPartRequestRunContext> {
  return {
    id: ENTITY_ACTION_IDS.workshopPartRequestAssign,
    kind: 'run',
    label: state.label,
    icon: Link2,
    isAllowed: canManageWorkshopTasks,
    isEnabled: () => state.entries.length > 0,
    children: state.entries.map((entry) => ({
      id: workshopPartRequestAssignActionId(entry.lineItemId),
      label: entry.label,
      icon: Link2,
      run: (_record, context) => context.open(workshopPartRequestAssignActionId(entry.lineItemId)),
    })),
    run: () => {},
  }
}
