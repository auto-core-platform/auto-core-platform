import type { TaskLineItemInput } from './useWorkshopTaskLineItems'

/** The lines as the last save left them; `count` tells whether that answer came after an edit was made. */
export type SavedLines = { count: number; lineItems: TaskLineItemInput[] }

export function nextSavedLines(previous: SavedLines | undefined, lineItems: TaskLineItemInput[] = []): SavedLines {
  return { count: (previous?.count ?? 0) + 1, lineItems }
}

/** The edited lines, rebased when a save answered that the lines on screen do not show yet. */
export function linesToSend(
  saved: SavedLines | undefined,
  edit: { savedCount: number; seen: TaskLineItemInput[]; next: TaskLineItemInput[]; shownIds: ReadonlySet<string | undefined> },
): TaskLineItemInput[] {
  if (!saved || saved.count <= edit.savedCount) return edit.next
  return rebaseServerLines(edit, saved.lineItems)
}

/** The values a user can change on a fee line. */
const USER_FIELDS = ['qty', 'unitPrice', 'grossUnitPrice', 'description', 'taxRate', 'taxReason', 'costBearer', 'customerSharePct'] as const

/** A cleared kind (undefined) and a stored 0 are the same: no discount (AUT-3889). */
const DISCOUNT_FIELDS = ['lineDiscountPercent', 'lineDiscountAmount'] as const

function isUnchanged(seen: TaskLineItemInput, next: TaskLineItemInput): boolean {
  return (
    USER_FIELDS.every((field) => (seen[field] ?? null) === (next[field] ?? null)) &&
    DISCOUNT_FIELDS.every((field) => (seen[field] ?? 0) === (next[field] ?? 0))
  )
}

/**
 * The server adds, resizes and removes standard fee lines while it saves (AUT-4070), and adds core lines to new
 * exchange parts (AUT-644). A list edited before that answer arrived would undo those changes, so it takes them
 * over; what the user changed or removed stays theirs.
 *
 * @param seen the lines on screen when the user made the edit
 * @param next the edited lines
 * @param shownIds the lines on screen when the running saves started
 * @param saved the lines as the previous save left them
 */
function rebaseServerLines(
  { seen, next, shownIds }: { seen: TaskLineItemInput[]; next: TaskLineItemInput[]; shownIds: ReadonlySet<string | undefined> },
  saved: TaskLineItemInput[],
): TaskLineItemInput[] {
  const seenById = new Map(seen.map((line) => [line.id, line]))
  const savedById = new Map(saved.map((line) => [line.id, line]))

  const kept = next.flatMap((line) => {
    const before = seenById.get(line.id)
    if (!line.id || !before?.standardFeeId) return [line]
    const current = savedById.get(line.id)
    if (current) return [isUnchanged(before, line) ? current : line]
    // Gone on the server: an automatic fee whose trigger was removed.
    return before.standardFeeAuto ? [] : [line]
  })
  const keptIds = new Set(kept.map((line) => line.id))
  // AUT-4068: a core line the server added to a new part stays with it.
  const addedByServer = (line: TaskLineItemInput) =>
    !!line.standardFeeAuto || (!!line.linkedLineId && keptIds.has(line.linkedLineId))
  // Only lines created by the running saves: one that was on screen and is gone now was removed by the user,
  // also when the save of that removal failed.
  const isNew = (line: TaskLineItemInput) => !shownIds.has(line.id) && !seenById.has(line.id) && !keptIds.has(line.id)
  const added = saved.filter((line) => isNew(line) && addedByServer(line))

  return [...kept, ...added]
}
