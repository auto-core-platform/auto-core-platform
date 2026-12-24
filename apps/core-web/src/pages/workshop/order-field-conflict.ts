import type { WorkshopOrder } from '@/api/types'

export const ORDER_FIELD_STALE_CODE = 'WORKSHOP_ORDER_FIELD_STALE'

export type ConflictField = 'notes' | 'reportedIssue' | 'priority' | 'pickupPromisedAt'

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
