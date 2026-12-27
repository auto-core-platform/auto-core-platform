import type { InventoryItem } from '@/api/types'
import { parseLineDecimal } from '@/lib/line-decimal'
import { lineDiscountPayload, type SalesOrderItemForm } from './sales-order-form'

/** Shortest text taken for a scan, as in the list search (AUT-1448). */
const MIN_SCAN_LENGTH = 4

/** On a tablet or phone, focusing a text field opens the on-screen keyboard: focus moves to buttons only. */
export function isTouchInput(): boolean {
  return window.matchMedia('(pointer: coarse)').matches
}

/** The server prices an untouched pick by the part alone; any other line must show the part's price, undiscounted. */
function hasSamePrice(line: SalesOrderItemForm, part: InventoryItem): boolean {
  if (line.price_source && line.price_source !== 'MANUAL') return true
  return Number(line.unit_price) === Number(part.price) && !('line_discount_value' in lineDiscountPayload(line))
}

/** The line a repeated pick raises: the last one with this part at the same price and a usable quantity; -1 for none. */
export function mergeTargetIndex(items: readonly SalesOrderItemForm[], part: InventoryItem): number {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const line = items[index]
    if (line.catalog_item_id === part.id && !line.is_labor && Number(line.quantity) > 0 && hasSamePrice(line, part)) return index
  }
  return -1
}

/** One piece more, within the three decimals the API takes: no floating-point remainder. */
export const raisedQuantity = (quantity: number) => Math.round((quantity + 1) * 1000) / 1000

/**
 * What Enter in a quantity field means: go on to the next part, take the text as a scan that landed there
 * (no quantity reads like a part number or an EAN), or stay because the quantity needs fixing.
 */
export function quantityEnter(text: string): 'next' | 'scan' | 'stay' {
  const { value, error } = parseLineDecimal('qty', text)
  if (!error) return value > 0 ? 'next' : 'stay'
  return error !== 'required' && text.trim().length >= MIN_SCAN_LENGTH ? 'scan' : 'stay'
}

export const lineQuantityId = (index: number) => `line-${index}-quantity`
export const isLineQuantityId = (id: string | undefined) => /^line-\d+-quantity$/.test(id ?? '')
