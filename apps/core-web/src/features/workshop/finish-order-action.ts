import { CheckCircle2 } from 'lucide-react'

import { canManageWorkshopTasks } from '@/features/actions/action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from '@/features/actions/entity-action'

export type FinishOrderRunContext = { finishOrder: () => void | Promise<void> }

/** AUT-3886: finishes an order whose work is all done, with the same dialog as ticking its last task. */
export function createFinishOrderAction(label: string): EntityActionDefinition<{ id: string }, FinishOrderRunContext> {
  return {
    id: ENTITY_ACTION_IDS.workOrderFinishPending,
    kind: 'run',
    label,
    icon: CheckCircle2,
    isAllowed: canManageWorkshopTasks,
    isEnabled: () => true,
    run: (_record, context) => context.finishOrder(),
  }
}
