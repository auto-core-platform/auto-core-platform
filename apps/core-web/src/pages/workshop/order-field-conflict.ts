import type { WorkshopOrder } from '@/api/types'

export const ORDER_FIELD_STALE_CODE = 'WORKSHOP_ORDER_FIELD_STALE'

export type ConflictField = 'notes' | 'reportedIssue' | 'priority'

/** A refused save: the own value next to the one somebody else stored in the meantime. */
export type OrderFieldConflict = {
  field: ConflictField
  /** The value the own edit started from. */
  base: string | null
  mine: string | null
  theirs: string | null
}

export function readOrderField(order: WorkshopOrder, field: ConflictField): string | null {
  if (field === 'notes') return order.notes ?? ''
  if (field === 'reportedIssue') return order.reportedIssue || order.reported_issue || ''
  return order.priority ?? null
}

/** Their text first, then what was added here; a rewritten own text is appended in full. */
export function mergeConflictingTexts(base: string, theirs: string, mine: string): string {
  const added = (base && mine.startsWith(base) ? mine.slice(base.length) : mine).trim()
  if (!added) return theirs
  return theirs ? `${theirs}\n${added}` : added
}
