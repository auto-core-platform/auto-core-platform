import type { ResolvedPartsPrice } from '@/api/parts-pricing'
import type { Customer } from '@/api/types'
import { parseDiscountValue } from '@/lib/discount'
import type { SalesOrderItemForm } from './sales-order-form'
import { followsServerPrice, priceUpdates } from './usePartLinePrices'

/** 0 to 100 with up to two decimals, comma or point; null for blank or anything else. */
export function parseLineDiscountPercent(text: string): number | null {
  const normalized = text.trim().replace(',', '.')
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(normalized)) return null
  const value = Number(normalized)
  return value <= 100 ? value : null
}

/** The line with a percentage discount; a typed one is the user's own, so the server keeps it. */
export function withPercentDiscount(item: SalesOrderItemForm, percent: number): SalesOrderItemForm {
  return {
    ...item,
    line_discount_type: 'PERCENTAGE',
    line_discount_value: percent > 0 ? percent : '',
    ...(item.price_source ? { price_source: 'MANUAL' as const } : {}),
  }
}

/** The percentage a line carries: 0 without a discount, null for a flat amount. */
function linePercent(item: SalesOrderItemForm): number | null {
  const value = parseDiscountValue(item.line_discount_value) ?? 0
  if (value === 0) return 0
  return item.line_discount_type === 'FLAT_AMOUNT' ? null : value
}

/**
 * Whether a customer change concerns the line. Without a previous customer a line not stored yet is left to the
 * server, which prices it for the new customer anyway.
 */
function isRepriceable(item: SalesOrderItemForm, previous: Customer | null): boolean {
  if (!item.catalog_item_id) return false
  return previous !== null || !followsServerPrice(item)
}

/** A manual line keeps its price (ADR-0056); only its discount can follow the new customer. */
function manualLineChange(item: SalesOrderItemForm, price: ResolvedPartsPrice) {
  const percent = Number(price.discount_percent)
  if (linePercent(item) === percent) return null
  const value = percent > 0 ? percent : ''
  return { unit_price: Number(item.unit_price), line_discount_type: 'PERCENTAGE' as const, line_discount_value: value }
}

/** The parts whose price the new customer has to be asked for. */
export function repriceablePartIds(items: readonly SalesOrderItemForm[], previous: Customer | null): string[] {
  return [...new Set(items.filter((item) => isRepriceable(item, previous)).map((item) => item.catalog_item_id!))].sort()
}

/** What the new customer's price would change on the line; null when it stays as it is. */
export function customerPriceChange(
  item: SalesOrderItemForm,
  previous: Customer | null,
  prices: ReadonlyMap<string, ResolvedPartsPrice>,
) {
  const price = isRepriceable(item, previous) ? prices.get(item.catalog_item_id!) : undefined
  if (!price) return null
  const manual = item.price_source === 'MANUAL'
  const updates = manual ? manualLineChange(item, price) : priceUpdates(item, price)
  return updates && { ...updates, price_source: manual ? ('MANUAL' as const) : price.price_source }
}

/**
 * The lines after the answer. "Adjust": they take the new customer's price and discount. "Keep": lines the server
 * still prices become manual, so the new customer does not reprice them.
 */
export function linesAfterCustomerChange(
  items: readonly SalesOrderItemForm[],
  answer: 'adjust' | 'keep',
  previous: Customer | null,
  prices: ReadonlyMap<string, ResolvedPartsPrice>,
): SalesOrderItemForm[] {
  return items.map((item) => {
    const change = customerPriceChange(item, previous, prices)
    if (!change) return item
    if (answer === 'adjust') return { ...item, ...change }
    return followsServerPrice(item) ? { ...item, price_source: 'MANUAL' } : item
  })
}
