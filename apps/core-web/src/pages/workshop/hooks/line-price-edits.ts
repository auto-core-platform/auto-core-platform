import type { TaskLineItemInput } from './useWorkshopTaskLineItems'
import { editedFeeFields, type SavedLines } from './rebaseStandardFeeLines'

function discountChanged(seen: TaskLineItemInput, next: TaskLineItemInput): boolean {
  return (
    (seen.lineDiscountPercent ?? 0) !== (next.lineDiscountPercent ?? 0) ||
    (seen.lineDiscountAmount ?? 0) !== (next.lineDiscountAmount ?? 0)
  )
}

/**
 * AUT-4062: marks the lines whose price or discount the user changed, each on its own. The marks stay while
 * saves run, so a typed value is sent again also after the save that carried it has failed. Fee lines also mark
 * their other values.
 */
export function markPriceEdits(seen: TaskLineItemInput[], next: TaskLineItemInput[]): TaskLineItemInput[] {
  const seenById = new Map(seen.map((line) => [line.id, line]))
  return next.map((line) => {
    const before = seenById.get(line.id)
    if (!before) return line
    return {
      ...line,
      priceEdited: before.priceEdited || before.unitPrice !== line.unitPrice,
      discountEdited: before.discountEdited || discountChanged(before, line),
      feeEdits: editedFeeFields(before, line),
    }
  })
}

function savedPrice({ unitPrice, grossUnitPrice, priceSource }: TaskLineItemInput) {
  return { unitPrice, grossUnitPrice, priceSource }
}

function savedDiscount({ lineDiscountPercent, lineDiscountAmount }: TaskLineItemInput) {
  return { lineDiscountPercent, lineDiscountAmount }
}

/**
 * The server reprices lines while it saves, for example for a new payer. An edit made while saves run still
 * holds the former price, which the server would take as typed by hand, so the price and the discount the user
 * did not change are those of the last answer.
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
    if (!current) return line
    return {
      ...line,
      ...(line.priceEdited ? {} : savedPrice(current)),
      ...(line.discountEdited ? {} : savedDiscount(current)),
    }
  })
}
