import { Clock } from 'lucide-react'

import type { MissingWorkRow } from '@/features/workshop/missing-work'
import { canManageWorkshopTasks } from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'
import { sanitizeActionIdSegment } from './work-order-row-actions'

export type ApplyClockedHoursRunContext = { apply: (row: MissingWorkRow) => void }

/** AUT-4060: "Übernehmen" of one task; the page button and Cmd+K run the same action. */
export function createApplyClockedHoursAction(
  label: string,
  /** With a row, the action gets its own id, so an order with several tasks lists each one apart. */
  row?: MissingWorkRow,
): EntityActionDefinition<{ id: string }, ApplyClockedHoursRunContext> {
  const id = ENTITY_ACTION_IDS.workOrderApplyClockedHours
  return {
    id: row ? `${id}.${sanitizeActionIdSegment(row.taskId)}` : id,
    label,
    icon: Clock,
    isAllowed: canManageWorkshopTasks,
    isEnabled: () => Boolean(row?.applyLineId),
    whenUnavailable: 'hide',
    run: (_record, context) => row && context.apply(row),
  }
}
