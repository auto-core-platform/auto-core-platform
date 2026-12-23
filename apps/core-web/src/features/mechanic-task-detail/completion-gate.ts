import type { MechanicTaskDetail } from '@/api/mechanic'
import type { InspectionChecklistData } from '@/components/workshop/WorkshopTaskInspectionChecklistView'
import { PICKERL_TASK_TITLE } from '@/features/workshop/pickerl.constants'

type ChecklistItem = InspectionChecklistData['items'][number]

/** The server flag decides (renamed task, or the title without a checklist); the title only stands in when it is missing. */
export function hasInspectionChecklist(task: Pick<MechanicTaskDetail, 'taskTitle' | 'hasPickerlChecklist'>): boolean {
  return task.hasPickerlChecklist ?? task.taskTitle === PICKERL_TASK_TITLE
}

/** AUT-3190: what still keeps a §57a checklist from being completed (same rule as the server). */
export function summarizeChecklist(items: ChecklistItem[]) {
  const open = items.filter((item) => item.passed === null)
  const defects = items.filter((item) => item.passed === false)
  return {
    total: items.length,
    openCount: open.length,
    defects,
    firstOpenId: open[0]?.id ?? null,
    firstDefectWithoutNoteId: defects.find((item) => !item.notes?.trim())?.id ?? null,
  }
}

/** The finding notes with every defect line added that they do not contain yet. */
export function appendDefectLines(notes: string, lines: string[]): string {
  const missing = lines.filter((line) => !notes.includes(line))
  return [notes.trim(), ...missing].filter(Boolean).join('\n')
}

/** Scrolls a checklist row into view and focuses its verdict button or note field. */
export function focusChecklistItem(itemId: string, control: 'verdict' | 'note'): void {
  const target = document.querySelector<HTMLElement>(
    `[data-inspection-item="${itemId}"] ${control === 'note' ? 'input' : 'button'}`,
  )
  target?.scrollIntoView({ block: 'center' })
  target?.focus({ preventScroll: true })
}
