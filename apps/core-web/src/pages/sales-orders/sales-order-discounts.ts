import type { Customer } from '@/api/types'
import { parseDiscountValue } from '@/lib/discount'
import type { SalesOrderItemForm } from './sales-order-form'
import { followsServerPrice } from './usePartLinePrices'

/** AUT-3381: the fixed parts discount of a customer in percent; 0 without one. */
export function customerPartsDiscount(customer: Customer | null | undefined): number {
  return Number(customer?.parts_discount_percent ?? 0)
}

/** 0 to 100 with up to two decimals, comma or point; null for blank or anything else. */
export function parseLineDiscountPercent(text: string): number | null {
  const normalized = text.trim().replace(',', '.')
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(normalized)) return null
  const value = Number(normalized)
  return value <= 100 ? value : null
}

/** The percentage a line carries: 0 without a discount, null for a flat amount. */
function linePercent(item: SalesOrderItemForm): number | null {
  const value = parseDiscountValue(item.line_discount_value) ?? 0
  if (value === 0) return 0
  return item.line_discount_type === 'FLAT_AMOUNT' ? null : value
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

/**
 * Whether changing the customer should ask about the discounts: a stock line differs from the new customer's
 * discount. Without a previous customer only a discount already on a line counts.
 */
export function needsDiscountQuestion(
  items: readonly SalesOrderItemForm[],
  previous: Customer | null,
  next: Customer | null,
): boolean {
  if (!next || previous?.id === next.id) return false
  const target = customerPartsDiscount(next)
  return items.some((item) => {
    if (!item.catalog_item_id) return false
    const percent = linePercent(item)
    if (!previous && percent === 0) return false
    return percent !== target
  })
}

/**
 * The lines after the answer. "Adjust": stock lines take the new discount; lines the server still prices are left to
 * it. "Keep": those lines become manual, so the new customer does not reprice them.
 */
export function linesAfterCustomerChange(
  items: readonly SalesOrderItemForm[],
  answer: 'adjust' | 'keep',
  next: Customer,
): SalesOrderItemForm[] {
  return items.map((item) => {
    if (answer === 'keep') {
      return followsServerPrice(item) ? { ...item, price_source: 'MANUAL' } : item
    }
    if (!item.catalog_item_id || followsServerPrice(item)) return item
    return withPercentDiscount(item, customerPartsDiscount(next))
  })
}
