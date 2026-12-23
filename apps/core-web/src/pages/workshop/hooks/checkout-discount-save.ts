import { parseDiscountValue } from '@/lib/discount'
import type { Invoice } from '@/api/types'
import { buildInvoiceLineDiscountUpdates, type InvoiceLineDiscountUpdate } from './useWorkshopCheckout.logic'
import type { DiscountState } from './useWorkshopCalculations'

export type CheckoutRows = Map<string, { lineItem: { id: string } }>

/** The overrides that differ from what the draft already stores (AUT-4046). */
export function unsavedDiscountUpdates(
  overrides: Record<string, DiscountState>,
  rows: CheckoutRows,
  items: Invoice['items'],
): InvoiceLineDiscountUpdate[] {
  return changedDiscounts(buildInvoiceLineDiscountUpdates(overrides, rows, items), items)
}

/** The updates whose discount the invoice line does not have yet. */
export function changedDiscounts(
  updates: InvoiceLineDiscountUpdate[],
  items: Invoice['items'],
): InvoiceLineDiscountUpdate[] {
  const stored = new Map(items.map((item) => [item.id, item]))
  return updates.filter((update) => {
    const item = stored.get(update.id)
    if ((item?.line_discount_type ?? null) !== update.discountType) return true
    return update.discountType !== null && Number(item?.line_discount_value) !== update.discountValue
  })
}

/** True when a discount was entered for an order line that no invoice line can hold yet. */
export function hasUnplacedDiscount(
  overrides: Record<string, DiscountState>,
  rows: CheckoutRows,
  items: Invoice['items'],
): boolean {
  const placed = new Set(items.map((item) => item.workshop_task_line_item_id))
  return Object.entries(overrides).some(([rowKey, discount]) => {
    const row = rows.get(rowKey)
    if (!row || placed.has(row.lineItem.id)) return false
    return Boolean(discount.type) && (parseDiscountValue(discount.value) ?? 0) > 0
  })
}
