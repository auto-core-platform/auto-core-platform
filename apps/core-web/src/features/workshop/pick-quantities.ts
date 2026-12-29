import type { WorkshopOrder } from '@/api/types'
import type { WorkshopPickAvailabilityLine } from '@/api/workshop'
import { getOrderedQuantity } from '@/features/workshop/pick-availability'
import type { PickLineError } from '@/features/workshop/pick-failure'
import { getPickQuantityReadings, isFractionalUnit, parsePickQuantity } from '@/features/workshop/pick-units'
import { formatQuantity } from '@/lib/format/display'
import { getRequiredPartLines, type WorkshopRequiredPartLine } from './pick-utils'

/**
 * Picked/open derivation lives outside pick-utils so the startup bundle
 * does not grow (AUT-1025 budget).
 */
export interface WorkshopPickDrawerLine extends WorkshopRequiredPartLine {
  /** Already staged or consumed (AUT-2041). */
  pickedQuantity: number
  /** Still to pick: required minus picked, never negative. */
  openQuantity: number
  /** Open minus the part bound to an order: what the pick accepts (AUT-2762). Equals `openQuantity` without orders. */
  displayOpenQuantity: number
}

export function getPickDrawerLines(
  order: WorkshopOrder | null | undefined,
  availability?: ReadonlyMap<string, WorkshopPickAvailabilityLine>,
): WorkshopPickDrawerLine[] {
  const pickedById = new Map<string, number>()
  for (const task of order?.tasks ?? []) {
    for (const lineItem of task.lineItems ?? []) {
      pickedById.set(lineItem.id, Math.max(0, Number(lineItem.pickedQty ?? 0) || 0))
    }
  }

  return getRequiredPartLines(order).map((line) => {
    const pickedQuantity = pickedById.get(line.workshopTaskLineItemId) ?? 0
    const openQuantity = Math.max(0, line.requiredQuantity - pickedQuantity)
    const ordered = getOrderedQuantity(availability?.get(line.workshopTaskLineItemId))
    return { ...line, pickedQuantity, openQuantity, displayOpenQuantity: Math.max(0, openQuantity - ordered) }
  })
}

export function getTotalOpenQuantity(lines: WorkshopPickDrawerLine[]): number {
  return lines.reduce((sum, line) => sum + line.displayOpenQuantity, 0)
}

const toThousandths = (value: number) => Math.round(value * 1000)

/** Row error for a quantity above the open one (compared at the 3 decimals a pick allows); `available` offers the whole units still open, like the server. */
function overOpenLineError(
  line: WorkshopPickDrawerLine,
  quantity: number,
  text: (values: { itemNo: string; requested: string; open: string }) => string,
) {
  if (toThousandths(quantity) <= toThousandths(line.openQuantity)) return null
  const open = toThousandths(line.openQuantity) / 1000
  const whole = Math.floor(open)
  return {
    lineId: line.workshopTaskLineItemId,
    available: whole > 0 ? whole : null,
    text: text({ itemNo: line.itemNo, requested: formatQuantity(quantity), open: formatQuantity(open) }),
  }
}

export interface PickQuantityTexts {
  invalid: (itemNo: string) => string
  invalidDecimal: (itemNo: string) => string
  ambiguous: (values: { itemNo: string; grouped: string; decimal: string }) => string
  exceedsOpen: (values: { itemNo: string; requested: string; open: string }) => string
}

/** Why a typed quantity cannot be read. */
function unreadableLineError(line: WorkshopPickDrawerLine, raw: string, texts: PickQuantityTexts, language: string): string {
  const readings = getPickQuantityReadings(raw, language)
  if (!readings) return (isFractionalUnit(line.unit) ? texts.invalidDecimal : texts.invalid)(line.itemNo)
  // Plain digits, so that neither reading can be taken for the other.
  return texts.ambiguous({ itemNo: line.itemNo, grouped: String(readings.grouped), decimal: String(readings.decimal) })
}

export interface NormalizedPickItems {
  items: Array<{ workshopTaskLineItemId: string; quantity: number }>
  error: string | null
  overLine?: PickLineError & { text: string }
}

/** Parses the entered quantities into pick items; stops at the first invalid or over-open line. */
export function normalizePickItems(
  lines: WorkshopPickDrawerLine[],
  quantitiesByLineId: Record<string, string>,
  texts: PickQuantityTexts,
  language: string,
): NormalizedPickItems {
  const items = new Map<string, { workshopTaskLineItemId: string; quantity: number }>()
  for (const line of lines) {
    const id = line.workshopTaskLineItemId
    const rawValue = quantitiesByLineId[id]?.trim() ?? ''
    if (line.openQuantity <= 0 || !rawValue) continue
    const quantity = parsePickQuantity(rawValue, line.unit, language)
    if (quantity === null) return { items: [], error: unreadableLineError(line, rawValue, texts, language) }
    if (quantity === 0) continue
    const overLine = overOpenLineError(line, quantity, texts.exceedsOpen)
    if (overLine) return { items: [], error: null, overLine }
    items.set(id, { workshopTaskLineItemId: id, quantity: (items.get(id)?.quantity ?? 0) + quantity })
  }
  return { items: Array.from(items.values()), error: null }
}

/** Greyed-out row attributes of a fully picked line. */
export function getPickRowDoneProps(openQuantity: number) {
  return openQuantity <= 0
    ? { className: 'bg-muted/40 text-muted-foreground', 'data-line-done': 'true' }
    : {}
}

/** Confirm stays off until the order can be picked into a tote with at least one quantity. */
export function isPickConfirmDisabled(state: {
  isPickEligible: boolean
  hasTote: boolean
  hasPositiveQuantity: boolean
  isPending: boolean
  isOrderLoading: boolean
}): boolean {
  return !state.isPickEligible || !state.hasTote || !state.hasPositiveQuantity || state.isPending || state.isOrderLoading
}
