import { Recycle } from 'lucide-react'

import { canManageWorkshopTasks } from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type CoreLineRunContext = { openCoreLines: () => void }

/** AUT-644: opens the Altteil / Pfand panel of a part line; Cmd+K lists one entry per line on screen. */
export function createCoreLinesAction(
  label: string,
  id: string = ENTITY_ACTION_IDS.workOrderCoreLines,
): EntityActionDefinition<{ id: string }, CoreLineRunContext> {
  return {
    id,
    kind: 'run',
    label,
    icon: Recycle,
    isAllowed: canManageWorkshopTasks,
    isEnabled: () => true,
    run: (_record, context) => context.openCoreLines(),
  }
}
