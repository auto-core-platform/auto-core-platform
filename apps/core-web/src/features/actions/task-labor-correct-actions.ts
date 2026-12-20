import { Clock } from 'lucide-react'

import type { WorkshopLaborEntry } from '@/api/workshop-labor-entries'
import { canCorrectWorkshopLaborEntries } from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'
import { sanitizeActionIdSegment } from './work-order-row-actions'

export type TaskLaborCorrectRunContext = { open: (entry: WorkshopLaborEntry) => void }

type RecordRef = { id: string }

/** AUT-3001: the button of one clocked entry; same id as the Cmd+K action, which lists the entries of the task. */
export function createTaskLaborCorrectButtonAction(
  entry: WorkshopLaborEntry,
  label: string,
): EntityActionDefinition<RecordRef, TaskLaborCorrectRunContext> {
  return {
    id: ENTITY_ACTION_IDS.workOrderTaskLaborCorrect,
    label,
    icon: Clock,
    isAllowed: canCorrectWorkshopLaborEntries,
    isEnabled: () => entry.endedAt !== null,
    whenUnavailable: 'hide',
    run: (_record, context) => context.open(entry),
  }
}

/** "Auftragszeit korrigieren" in Cmd+K: pick the clocked entry of the task, then the dialog with the reason opens. */
export function createTaskLaborCorrectAction(
  entries: readonly WorkshopLaborEntry[],
  labels: { action: string; entry: (entry: WorkshopLaborEntry) => string },
  /** With a task, the palette entry gets its own id, so an order with several tasks lists each one apart. */
  taskId?: string,
): EntityActionDefinition<RecordRef, TaskLaborCorrectRunContext> {
  const closed = entries.filter((entry) => entry.endedAt !== null)
  const id = taskId ? `${ENTITY_ACTION_IDS.workOrderTaskLaborCorrect}.${sanitizeActionIdSegment(taskId)}` : ENTITY_ACTION_IDS.workOrderTaskLaborCorrect
  return {
    id,
    label: labels.action,
    icon: Clock,
    isAllowed: canCorrectWorkshopLaborEntries,
    isEnabled: () => closed.length > 0,
    children: closed.map((entry) => ({
      id: `${id}.${sanitizeActionIdSegment(entry.id)}`,
      label: labels.entry(entry),
      icon: Clock,
      run: (_record: RecordRef, context: TaskLaborCorrectRunContext) => context.open(entry),
    })),
    run: () => {},
  }
}
