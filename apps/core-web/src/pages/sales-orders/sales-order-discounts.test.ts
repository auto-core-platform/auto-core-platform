import { describe, expect, it } from 'vitest'
import type { ResolvedPartsPrice } from '@/api/parts-pricing'
import type { Customer } from '@/api/types'
import type { SalesOrderItemForm } from './sales-order-form'
import {
  linesAfterCustomerChange,
  customerPriceChange,
  parseLineDiscountPercent,
  repriceablePartIds,
  withPercentDiscount,
} from './sales-order-discounts'

const previous = { id: 'a' } as Customer
const prices = (discount: string, unit = '100.00') =>
  new Map([
    ['part-1', { catalog_item_id: 'part-1', unit_price: unit, discount_percent: discount, price_source: 'GROUP_RULE' } as ResolvedPartsPrice],
  ])
const line = (over: Partial<SalesOrderItemForm> = {}): SalesOrderItemForm => ({
  catalog_item_id: 'part-1',
  description: 'Pad',
  quantity: 1,
  unit_price: 100,
  line_discount_type: 'PERCENTAGE',
  line_discount_value: 15,
  ...over,
})

describe('sales order discounts (AUT-3381)', () => {
  it('reads 0 to 100 percent with a decimal comma and refuses the rest', () => {
    expect(['0', '12,5', '100', '', '101', '-1', 'x'].map(parseLineDiscountPercent)).toEqual([
      0, 12.5, 100, null, null, null, null,
    ])
  })

  it('makes a typed percentage the line’s own, and 0 removes the discount', () => {
    expect(withPercentDiscount(line({ price_source: 'COMMON_PRICE' }), 10)).toMatchObject({
      line_discount_value: 10,
      price_source: 'MANUAL',
    })
    expect(withPercentDiscount(line(), 0)).toMatchObject({ line_discount_value: '' })
  })

  it('asks the server for the stock lines only', () => {
    expect(repriceablePartIds([line({ order_item_id: 'l1' }), line()], previous)).toEqual(['part-1'])
    expect(repriceablePartIds([line({ catalog_item_id: undefined })], previous)).toEqual([])
  })

  it('keeps the typed price of a manual line and changes only its discount', () => {
    const manual = line({ price_source: 'MANUAL', unit_price: 80 })
    expect(customerPriceChange(manual, previous, prices('10'))).toMatchObject({
      unit_price: 80,
      line_discount_value: 10,
      price_source: 'MANUAL',
    })
    expect(customerPriceChange(manual, previous, prices('15'))).toBeNull()
    // A flat amount is not the new percentage, even with the same number.
    expect(customerPriceChange(line({ price_source: 'MANUAL', line_discount_type: 'FLAT_AMOUNT' }), previous, prices('15'))).not.toBeNull()
  })

  it('skips without a previous customer only lines the server still prices', () => {
    expect(repriceablePartIds([line({ price_source: 'COMMON_PRICE' })], null)).toEqual([])
    // A line stored for the walk-in customer keeps its price unless it is asked about.
    expect(repriceablePartIds([line({ order_item_id: 'l1', price_source: 'COMMON_PRICE' })], null)).toEqual(['part-1'])
  })

  it('changes price and discount to the server’s, and nothing when both match', () => {
    const stored = line({ order_item_id: 'l1' })
    expect(customerPriceChange(stored, previous, prices('15'))).toBeNull()
    expect(customerPriceChange(stored, previous, prices('15', '90.00'))).toMatchObject({
      unit_price: 90,
      line_discount_value: 15,
      price_source: 'GROUP_RULE',
    })
    const [adjusted] = linesAfterCustomerChange([stored], 'adjust', previous, prices('0'))
    expect(adjusted).toMatchObject({ line_discount_value: '', price_source: 'GROUP_RULE' })
  })

  it('keeps the discounts by making server-priced lines manual', () => {
    const lines = [line({ price_source: 'COMMON_PRICE' }), line({ order_item_id: 'l1', price_source: 'COMMON_PRICE' })]
    const [fresh, stored] = linesAfterCustomerChange(lines, 'keep', previous, prices('10'))
    expect(fresh).toMatchObject({ line_discount_value: 15, price_source: 'MANUAL' })
    expect(stored).toBe(lines[1])
  })
})
