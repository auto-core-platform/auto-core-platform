import { describe, expect, it } from 'vitest'

import type { ResolvedPartsPrice } from '@/api/parts-pricing'
import { followsServerPrice, priceNoteFor, priceUpdates } from './usePartLinePrices'

const line = {
  catalog_item_id: 'part-1',
  description: 'Filter',
  quantity: 1,
  unit_price: 18,
  price_source: 'COMMON_PRICE' as const,
}
const price = {
  catalog_item_id: 'part-1',
  unit_price: '20.00',
  discount_percent: '10',
  price_group_code: 'WERK',
  rule_name: 'Alle Teile',
  below_cost: false,
  no_price: false,
} as ResolvedPartsPrice
const prices = new Map([['part-1', price]])

describe('sales order part line prices', () => {
  it.each([
    ['a freshly picked part', line, true],
    ['a typed-over price', { ...line, price_source: 'MANUAL' as const }, false],
    ['a stored line', { ...line, order_item_id: 'line-1' }, false],
    ['a free line', { ...line, catalog_item_id: undefined }, false],
  ])('follows the server price for %s: %#', (_case, candidate, expected) => {
    expect(followsServerPrice(candidate)).toBe(expected)
  })

  it('writes price and discount only while the line shows something else', () => {
    expect(priceUpdates(line, price)).toEqual({
      unit_price: 20,
      line_discount_type: 'PERCENTAGE',
      line_discount_value: 10,
    })
    expect(priceUpdates({ ...line, unit_price: 20, line_discount_value: 10 }, price)).toBeNull()
  })

  it('names the group of a stored line and of a new one, and nothing for a manual price', () => {
    expect(priceNoteFor({ ...line, order_item_id: 'line-1' }, prices, new Map([['line-1', { groupCode: 'FLEET', ruleName: 'Bremsen' }]]))).toEqual({
      groupCode: 'FLEET',
      ruleName: 'Bremsen',
    })
    expect(priceNoteFor(line, prices)).toMatchObject({ groupCode: 'WERK', ruleName: 'Alle Teile' })
    expect(priceNoteFor({ ...line, price_source: 'MANUAL' }, prices)).toEqual({})
  })
})
