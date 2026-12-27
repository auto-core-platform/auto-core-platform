import { describe, expect, it } from 'vitest'
import type { Customer } from '@/api/types'
import type { SalesOrderItemForm } from './sales-order-form'
import {
  linesAfterCustomerChange,
  needsDiscountQuestion,
  parseLineDiscountPercent,
  withPercentDiscount,
} from './sales-order-discounts'

const customer = (id: string, percent?: string) => ({ id, parts_discount_percent: percent }) as Customer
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

  it('asks only when a stock line differs from the new customer’s discount', () => {
    const old = customer('a', '15')
    expect(needsDiscountQuestion([line()], old, customer('b', '10'))).toBe(true)
    expect(needsDiscountQuestion([line()], old, customer('b'))).toBe(true)
    expect(needsDiscountQuestion([line()], old, customer('b', '15'))).toBe(false)
    expect(needsDiscountQuestion([line({ catalog_item_id: undefined })], old, customer('b'))).toBe(false)
    expect(needsDiscountQuestion([], old, customer('b'))).toBe(false)
    expect(needsDiscountQuestion([line()], old, null)).toBe(false)
    // Parts added before any customer have no discount yet: nothing to ask.
    expect(needsDiscountQuestion([line({ line_discount_value: '' })], null, customer('b', '15'))).toBe(false)
  })

  it('adjusts stored lines to the new discount and leaves server-priced new lines to the server', () => {
    const lines = [line({ order_item_id: 'l1' }), line({ price_source: 'COMMON_PRICE' })]
    const [stored, fresh] = linesAfterCustomerChange(lines, 'adjust', customer('b', '10'))
    expect(stored.line_discount_value).toBe(10)
    expect(fresh).toBe(lines[1])
  })

  it('keeps the discounts by making server-priced lines manual', () => {
    const [fresh] = linesAfterCustomerChange([line({ price_source: 'COMMON_PRICE' })], 'keep', customer('b', '10'))
    expect(fresh).toMatchObject({ line_discount_value: 15, price_source: 'MANUAL' })
  })
})
