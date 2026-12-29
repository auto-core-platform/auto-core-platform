/**
 * Status colours that are not a pill (`StatusBadge` is the pill): a quiet word in a table, a field that needs a value,
 * a row that has just changed, a notice line.
 */

/** Where the part of a line is, as a coloured word. */
export const partStateTone = {
  REQUESTED: 'text-warning',
  PENDING_PICK: 'text-warning',
  STAGED: 'text-info',
  CONSUMED: 'text-success',
  CANCELLED: 'text-muted-foreground',
} as const

/** A line field without a value that somebody has to fill in. */
export const missingValueTone = 'border-warning/50 bg-warning/10 line-quiet:border-warning/50 line-quiet:bg-warning/10'

/** A row that just took the added quantity. */
export const changedRowTone = 'bg-info/10'

/** Actual against standard hours. */
export const efficiencyTone = {
  good: 'border-success/30 bg-success/15 text-success',
  low: 'border-warning/30 bg-warning/15 text-warning',
} as const

/** The notice line of a document; only what blocks something has a red frame, which `Alert` draws itself. */
export const noticeTone = { danger: '', warning: 'border-warning/40 bg-warning/10', info: '' } as const
