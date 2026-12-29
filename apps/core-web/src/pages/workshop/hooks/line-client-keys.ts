import type { SavedLines } from './rebaseStandardFeeLines'
import type { TaskLineItemInput } from './useWorkshopTaskLineItems'

/** A line added in the browser is `li-<key>` until the server has it. */
const NEW_LINE_ID = /^li-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i

export function isClientTempLineItemId(id: string): boolean {
  return id.startsWith('tmp-') || id.startsWith('li-')
}

/** The key a new line is sent with; the server uses it as the line id. */
export function clientKeyFields(id: string | undefined): { clientKey?: string } {
  const key = id?.match(NEW_LINE_ID)?.[1]
  return key ? { clientKey: key } : {}
}

/**
 * AUT-4068: an edit made while saves run still calls a new line by its temporary id. Once a save has created it,
 * the line goes by the server id, so it is updated and not removed and added again.
 */
export function adoptSavedIds(saved: SavedLines | undefined, lines: TaskLineItemInput[]): TaskLineItemInput[] {
  if (!saved) return lines
  const savedById = new Map(saved.lineItems.map((line) => [line.id, line]))
  return lines.map((line) => {
    const key = clientKeyFields(line.id).clientKey
    const current = key ? savedById.get(key) : undefined
    if (!current) return line
    return {
      ...line,
      id: current.id,
      // Filled by the server on creation; the edit does not know them yet.
      standardAw: line.standardAw ?? current.standardAw,
      internalCostRate: line.internalCostRate ?? current.internalCostRate,
    }
  })
}
