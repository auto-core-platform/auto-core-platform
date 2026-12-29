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

/** The values a user can change on a fee line; those of one group only make sense together. */
const USER_FIELDS = [
  ['qty'],
  ['unitPrice', 'grossUnitPrice'],
  ['description'],
  ['taxRate', 'taxReason'],
  ['costBearer', 'customerSharePct'],
  ['lineDiscountPercent', 'lineDiscountAmount'],
] as const

export type FeeField = (typeof USER_FIELDS)[number][number]

function valueOf(line: TaskLineItemInput, field: FeeField) {
  // A cleared discount (undefined) and a stored 0 are the same: no discount (AUT-3889).
  return line[field] ?? (field === 'lineDiscountPercent' || field === 'lineDiscountAmount' ? 0 : null)
}

/**
 * The values of a fee line the user changed since the running saves started, `next` included. They stay marked, so
 * they are sent again also after the save that carried them has failed.
 */
export function editedFeeFields(before: TaskLineItemInput, next: TaskLineItemInput): FeeField[] | undefined {
  if (!before.standardFeeId) return undefined
  const changed = USER_FIELDS.filter((group) => group.some((field) => valueOf(before, field) !== valueOf(next, field))).flat()
  return [...new Set([...(before.feeEdits ?? []), ...changed])]
}

/** The saved fee line with what the user changed on it. */
function withFeeEdits(line: TaskLineItemInput, current: TaskLineItemInput): TaskLineItemInput {
  const edited = new Set(line.feeEdits)
  if (edited.size === 0) return current
  const untouched = USER_FIELDS.flat().filter((field) => !edited.has(field))
  return { ...line, ...Object.fromEntries(untouched.map((field) => [field, current[field]])) }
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
    if (current) return [withFeeEdits(line, current)]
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
