import type { WorkshopOrder } from '@/api/types'
import type { WorkshopPickAvailabilityLine } from '@/api/workshop'
import { getOrderedQuantity } from '@/features/workshop/pick-availability'
import type { PickLineError } from '@/features/workshop/pick-failure'
import { isFractionalUnit, parsePickQuantity } from '@/features/workshop/pick-units'
import { formatQuantity } from '@/lib/format/display'
import { getRequiredPartLines, type WorkshopRequiredPartLine } from './pick-utils'

/**
 * Picked/open derivation lives outside pick-utils so the startup bundle
 * does not grow (AUT-1025 budget).
 */
export interface WorkshopPickDrawerLine extends WorkshopRequiredPartLine {
  /** Already staged or consumed (AUT-2041). */
  pickedQuantity: number
  /** Part of `pickedQuantity` already issued: "Entnommen", no longer in the box (AUT-4112). */
  consumedQuantity: number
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
  const consumedById = new Map<string, number>()
  for (const task of order?.tasks ?? []) {
    for (const lineItem of task.lineItems ?? []) {
      pickedById.set(lineItem.id, Math.max(0, Number(lineItem.pickedQty ?? 0) || 0))
      consumedById.set(lineItem.id, Math.max(0, Number(lineItem.consumedQty ?? 0) || 0))
    }
  }

  return getRequiredPartLines(order).map((line) => {
    const pickedQuantity = pickedById.get(line.workshopTaskLineItemId) ?? 0
    const consumedQuantity = consumedById.get(line.workshopTaskLineItemId) ?? 0
    const openQuantity = Math.max(0, line.requiredQuantity - pickedQuantity)
    const ordered = getOrderedQuantity(availability?.get(line.workshopTaskLineItemId))
    return { ...line, pickedQuantity, consumedQuantity, openQuantity, displayOpenQuantity: Math.max(0, openQuantity - ordered) }
  })
}

export function getTotalOpenQuantity(lines: WorkshopPickDrawerLine[]): number {
  return lines.reduce((sum, line) => sum + line.displayOpenQuantity, 0)
}

const toThousandths = (value: number) => Math.round(value * 1000)

/** What is still in the box: picked without the issued part. */
export function getStagedQuantity(line: Pick<WorkshopPickDrawerLine, 'pickedQuantity' | 'consumedQuantity'>): number {
  return Math.max(0, toThousandths(line.pickedQuantity) - toThousandths(line.consumedQuantity)) / 1000
}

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
  exceedsOpen: (values: { itemNo: string; requested: string; open: string }) => string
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
): NormalizedPickItems {
  const items = new Map<string, { workshopTaskLineItemId: string; quantity: number }>()
  for (const line of lines) {
    const id = line.workshopTaskLineItemId
    const rawValue = quantitiesByLineId[id]?.trim() ?? ''
    if (line.openQuantity <= 0 || !rawValue) continue
    const quantity = parsePickQuantity(rawValue, line.unit)
    if (quantity === null) {
      return { items: [], error: (isFractionalUnit(line.unit) ? texts.invalidDecimal : texts.invalid)(line.itemNo) }
    }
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
