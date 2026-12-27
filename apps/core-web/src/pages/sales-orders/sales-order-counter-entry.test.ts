import { describe, expect, it } from 'vitest'
import type { InventoryItem } from '@/api/types'
import type { SalesOrderItemForm } from './sales-order-form'
import { mergeTargetIndex, quantityEnter, raisedQuantity } from './sales-order-counter-entry'

const part = { id: 'part-1', price: 10 } as InventoryItem
const line = (over: Partial<SalesOrderItemForm> = {}): SalesOrderItemForm => ({
  catalog_item_id: 'part-1',
  description: 'Ölfilter',
  quantity: 1,
  unit_price: 10,
  ...over,
})

describe('mergeTargetIndex (AUT-3383)', () => {
  it.each([
    ['a stored line at the part price', line(), 0],
    ['an untouched pick the server priced for the customer', line({ unit_price: 8, price_source: 'COMMON_PRICE' }), 0],
    ['a typed-over price that differs', line({ unit_price: 9, price_source: 'MANUAL' }), -1],
    ['a discounted line without a server price source', line({ line_discount_type: 'PERCENTAGE', line_discount_value: 5 }), -1],
    ['a line with an unreadable quantity', line({ quantity: Number.NaN }), -1],
    ['another part', line({ catalog_item_id: 'part-2' }), -1],
    ['a labor line', line({ is_labor: true }), -1],
  ])('%s', (_name, row, expected) => {
    expect(mergeTargetIndex([row], part)).toBe(expected)
  })

  it('raises the last of several matching lines', () => {
    expect(mergeTargetIndex([line(), line()], part)).toBe(1)
  })
})

describe('quantityEnter (AUT-3383)', () => {
  it.each([
    ['2', 'next'],
    ['1,5', 'next'],
    ['0', 'stay'],
    ['', 'stay'],
    ['x', 'stay'],
    ['OF-1025', 'scan'],
    ['4009026100261', 'scan'],
  ])('reads "%s" as %s', (text, expected) => {
    expect(quantityEnter(text)).toBe(expected)
  })
})

describe('raisedQuantity (AUT-3383)', () => {
  it('keeps to three decimals', () => {
    expect(0.118 + 1).not.toBe(1.118)
    expect(raisedQuantity(0.118)).toBe(1.118)
  })
})
