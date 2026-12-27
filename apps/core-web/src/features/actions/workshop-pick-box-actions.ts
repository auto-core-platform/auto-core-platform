import { Undo2 } from 'lucide-react'

import { canManageWorkshopTasks } from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'
import { sanitizeActionIdSegment } from './work-order-row-actions'

export function workshopPickBoxReturnedActionId(orderId: string): string {
  return `${ENTITY_ACTION_IDS.workshopPickBoxReturned}.${sanitizeActionIdSegment(orderId)}`
}

/** "Zurückgelegt": the box of a cancelled or stopped order is back in stock (AUT-4079), one child per waiting box. */
export function createWorkshopPickBoxReturnedAction(state: {
  label: string
  entries: ReadonlyArray<{ orderId: string; label: string }>
}): EntityActionDefinition<Record<string, never>, { boxReturned: (orderId: string) => void }> {
  return {
    id: ENTITY_ACTION_IDS.workshopPickBoxReturned,
    kind: 'run',
    label: state.label,
    icon: Undo2,
    isAllowed: canManageWorkshopTasks,
    isEnabled: () => state.entries.length > 0,
    children: state.entries.map((entry) => ({
      id: workshopPickBoxReturnedActionId(entry.orderId),
      label: entry.label,
      icon: Undo2,
      run: (_record, context) => context.boxReturned(entry.orderId),
    })),
    run: () => {},
  }
}
