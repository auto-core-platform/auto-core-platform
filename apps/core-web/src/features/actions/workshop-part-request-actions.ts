import { Link2 } from 'lucide-react'

import { canManageWorkshopTasks } from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'
import { sanitizeActionIdSegment } from './work-order-row-actions'

export function workshopPartRequestAssignActionId(lineItemId: string): string {
  return `${ENTITY_ACTION_IDS.workshopPartRequestAssign}.${sanitizeActionIdSegment(lineItemId)}`
}

type WorkshopPartRequestPaletteState = { label: string; entries: readonly { lineItemId: string; label: string }[] }

type WorkshopPartRequestRunContext = { open: (actionId: string) => void }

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
