import { describe, expect, it } from 'vitest'
import { missingQuantity, partStocks } from './sales-order-stock'

const open = new Map([['part-1', 22]])

describe('partStocks', () => {
  it('adds up two lines of the same part against one stock figure', () => {
    const stock = partStocks(
      [
        { catalog_item_id: 'part-1', quantity: '60' },
        { catalog_item_id: 'part-1', quantity: 40 },
      ],
      open,
    ).get('part-1')!
    expect(stock).toEqual({ required: 100, available: 22 })
    expect(missingQuantity(stock)).toBe(78)
  })

  it('counts what the order has picked as available to it', () => {
    const stock = partStocks([{ catalog_item_id: 'part-1', quantity: 25, picked_quantity: '3' }], open).get('part-1')!
    expect(missingQuantity(stock)).toBe(0)
  })

  it('leaves out free-text lines and parts without a stock figure', () => {
    expect(partStocks([{ quantity: 1 }, { catalog_item_id: 'unknown', quantity: 1 }], open).size).toBe(0)
  })
})
