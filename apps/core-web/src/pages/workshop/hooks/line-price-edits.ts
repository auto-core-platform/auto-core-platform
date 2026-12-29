import type { TaskLineItemInput } from './useWorkshopTaskLineItems'
import type { SavedLines } from './rebaseStandardFeeLines'

function priceChanged(seen: TaskLineItemInput, next: TaskLineItemInput): boolean {
  return (
    seen.unitPrice !== next.unitPrice ||
    (seen.lineDiscountPercent ?? 0) !== (next.lineDiscountPercent ?? 0) ||
    (seen.lineDiscountAmount ?? 0) !== (next.lineDiscountAmount ?? 0)
  )
}

/**
 * AUT-4062: marks the lines whose price or discount the user changed. The mark stays while saves run, so the
 * typed value is sent again also after the save that carried it has failed.
 */
export function markPriceEdits(seen: TaskLineItemInput[], next: TaskLineItemInput[]): TaskLineItemInput[] {
  const seenById = new Map(seen.map((line) => [line.id, line]))
  return next.map((line) => {
    const before = seenById.get(line.id)
    if (!before || !(before.priceEdited || priceChanged(before, line))) return line
    return { ...line, priceEdited: true }
  })
}

/**
 * The server reprices lines while it saves, for example for a new payer. An edit made while saves run still
 * holds the former price, which the server would take as typed by hand, so lines whose price the user did not
 * change take the price of the last answer.
 *
 * @param countAtStart answers received before the running saves started; up to then the screen was up to date
 */
export function withSavedPrices(
  saved: SavedLines | undefined,
  countAtStart: number,
  lines: TaskLineItemInput[],
): TaskLineItemInput[] {
  if (!saved || saved.count <= countAtStart) return lines
  const savedById = new Map(saved.lineItems.map((line) => [line.id, line]))
  return lines.map((line) => {
    const current = savedById.get(line.id)
    if (!current || line.priceEdited) return line
    const { unitPrice, grossUnitPrice, lineDiscountPercent, lineDiscountAmount, priceSource } = current
    return { ...line, unitPrice, grossUnitPrice, lineDiscountPercent, lineDiscountAmount, priceSource }
  })
}
