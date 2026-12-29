import type { LineVat } from './LineVatField'
import type { LineBearerPatch } from './line-cost-split'
import type { LineDiscountPatch } from './line-discount'
import { patchLineItem } from './task-line-item-edits'
import type { TaskLineItem } from './TaskLineItemEditor'

interface LineItemUpdatesInput {
  lineItems: TaskLineItem[]
  readOnly: boolean
  onLineItemsChange: (items: TaskLineItem[]) => void
}

/** Edits of one existing line (text, quantity, price, actual hours) and its removal. */
export function useLineItemUpdates({
  lineItems,
  readOnly,
  onLineItemsChange,
}: LineItemUpdatesInput) {
  function updateLineItemQuantity(lineItemId: string, nextQty: number) {
    if (readOnly || !Number.isFinite(nextQty) || nextQty <= 0) return
    const target = lineItems.find((lineItem) => lineItem.id === lineItemId)
    if (!target || target.qty === nextQty) return

    onLineItemsChange(patchLineItem(lineItems, lineItemId, { qty: nextQty }))
  }

  /** AUT-4061: the text on the invoice; an empty one keeps the stored text. */
  function updateLineItemDescription(lineItemId: string, nextDescription: string) {
    const description = nextDescription.trim()
    if (readOnly || !description) return
    onLineItemsChange(patchLineItem(lineItems, lineItemId, { description }))
  }

  function updateLineItemUnitPrice(lineItemId: string, nextUnitPrice: number) {
    if (readOnly || !Number.isFinite(nextUnitPrice) || nextUnitPrice < 0) return
    const target = lineItems.find((lineItem) => lineItem.id === lineItemId)
    if (!target || target.unitPrice === nextUnitPrice) return

    // A typed price is the user's own, also for a line that is not saved yet.
    const manual = target.priceSource ? { priceSource: 'MANUAL' as const } : {}
    onLineItemsChange(patchLineItem(lineItems, lineItemId, { unitPrice: nextUnitPrice, ...manual }))
  }

  function updateLineItemDiscount(lineItemId: string, patch: LineDiscountPatch) {
    if (readOnly) return
    const target = lineItems.find((lineItem) => lineItem.id === lineItemId)
    const manual = target?.priceSource ? { priceSource: 'MANUAL' as const } : {}
    onLineItemsChange(patchLineItem(lineItems, lineItemId, { ...patch, ...manual }))
  }

  function updateLineItemVat(lineItemId: string, vat: LineVat) {
    if (readOnly) return
    onLineItemsChange(patchLineItem(lineItems, lineItemId, vat))
  }

  function updateLineItemBearer(lineItemId: string, patch: LineBearerPatch) {
    if (readOnly) return
    onLineItemsChange(patchLineItem(lineItems, lineItemId, patch))
  }

  function updateLaborActualHours(lineItemId: string, nextActualHours: number | null) {
    if (readOnly) return
    const target = lineItems.find((lineItem) => lineItem.id === lineItemId)
    if (!target || target.type !== 'LABOR') return
    if ((target.actualHours ?? null) === nextActualHours) return

    onLineItemsChange(patchLineItem(lineItems, lineItemId, { actualHours: nextActualHours }))
  }

  function removeLineItem(lineItemId: string) {
    if (readOnly) return
    // AUT-644: the core and deposit lines of a removed part go with it.
    onLineItemsChange(lineItems.filter((lineItem) => lineItem.id !== lineItemId && lineItem.linkedLineId !== lineItemId))
  }

  return { updateLineItemDescription, updateLineItemQuantity, updateLineItemUnitPrice, updateLineItemDiscount, updateLineItemVat, updateLineItemBearer, updateLaborActualHours, removeLineItem }
}
