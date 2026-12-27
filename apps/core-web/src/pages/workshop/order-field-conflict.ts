import type { WorkshopOrder } from '@/api/types'

export const ORDER_FIELD_STALE_CODE = 'WORKSHOP_ORDER_FIELD_STALE'

export const TASK_NOTES_STALE_CODE = 'WORKSHOP_TASK_NOTES_STALE'

export type ConflictField = 'notes' | 'workshopNote' | 'reportedIssue' | 'priority' | 'pickupPromisedAt' | 'mechanicNotes'

/** A refused save: the own value next to the one somebody else stored in the meantime. */
export type OrderFieldConflict = {
  field: ConflictField
  /** Set for the fields of a task (mechanic notes, AUT-4382). */
  taskId?: string
  /** The value the own edit started from. */
  base: string | null
  mine: string | null
  theirs: string | null
}

export function readOrderField(order: WorkshopOrder, field: ConflictField, taskId?: string): string | null {
  if (field === 'mechanicNotes') return order.tasks?.find((task) => task.id === taskId)?.mechanicNotes ?? ''
  if (field === 'notes') return order.notes ?? ''
  if (field === 'workshopNote') return order.workshop_note ?? ''
  if (field === 'reportedIssue') return order.reportedIssue || order.reported_issue || ''
  if (field === 'priority') return order.priority ?? null
  return order.pickup_promised_at ? String(order.pickup_promised_at) : null
}

/** True when `added` starts a new word or sentence instead of continuing the last word or number of `base`. */
function startsAtBoundary(base: string, added: string): boolean {
  return /\s$/.test(base) || /^(\s|[,;:.!?](\s|$))/.test(added)
}

/** Their text first, then what was added here; a rewritten own text is appended in full. */
export function mergeConflictingTexts(base: string, theirs: string, mine: string): string {
  const rest = mine.startsWith(base) ? mine.slice(base.length) : null
  const appended = base !== '' && rest !== null && (rest === '' || startsAtBoundary(base, rest))
  const added = (appended ? rest : mine).trim()
  if (!added) return theirs
  return theirs ? `${theirs}\n${added}` : added
}
