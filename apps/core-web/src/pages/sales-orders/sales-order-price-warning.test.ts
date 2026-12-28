import { describe, expect, it } from 'vitest'
import { linePriceWarning, storedPriceWarning } from './sales-order-price-warning'
import { withSavedLines } from '@/api/sales-orders'
import type { SalesOrder } from '@/api/types'

const line = { order_item_id: 'l1', description: 'Teil', quantity: 1, unit_price: 20 }
const checked = [{ id: 'l1', quantity: '1', total: '20', below_cost: true }]

describe('order line price warning (AUT-3378)', () => {
  it('warns about a line under the minimum as the server checked it', () => {
    expect(linePriceWarning(line, checked)).toBe('belowMinimum')
    expect(linePriceWarning(line, [{ ...checked[0], below_cost: false }])).toBeUndefined()
  })

  it('drops an answer that belongs to an earlier price or quantity', () => {
    expect(linePriceWarning({ ...line, unit_price: 90 }, checked)).toBeUndefined()
    expect(linePriceWarning({ ...line, quantity: 2 }, checked)).toBeUndefined()
  })

  it('warns about a line worth nothing without asking the server', () => {
    expect(linePriceWarning({ ...line, unit_price: 0 }, [])).toBe('zero')
    expect(linePriceWarning({ ...line, line_discount_type: 'PERCENTAGE', line_discount_value: 100 }, [])).toBe('zero')
  })

  it('takes the resolved price of a picked part that is not stored yet', () => {
    expect(linePriceWarning({ ...line, order_item_id: undefined }, [], true)).toBe('belowMinimum')
  })

  it('says nothing while the line has an input error', () => {
    expect(linePriceWarning({ ...line, unit_price: NaN }, checked)).toBeUndefined()
    expect(linePriceWarning({ ...line, quantity: 0 }, [])).toBeUndefined()
  })

  it('reads a stored line', () => {
    expect(storedPriceWarning({ total: '0' })).toBe('zero')
    expect(storedPriceWarning({ total: '20', below_cost: true })).toBe('belowMinimum')
    expect(storedPriceWarning({ total: '20' })).toBeUndefined()
  })
})

describe('cached order after a save (AUT-3378)', () => {
  const cached = { items: [{ id: 'l1', total: '80', picked_quantity: '1' }] } as unknown as SalesOrder

  it('takes the new price flag and keeps what only the order read holds', () => {
    const saved = { items: [{ id: 'l1', total: '20', below_cost: true }] } as unknown as SalesOrder
    expect(withSavedLines(cached, saved)?.items).toEqual([
      { id: 'l1', total: '20', picked_quantity: '1', below_cost: true },
    ])
  })

  it('keeps number and unit of the part, which the answer to a save leaves out (AUT-4718)', () => {
    const part = { sku: 'OIL-5W30', unit: 'l' }
    const loaded = { items: [{ id: 'l1', catalog_item: part }] } as unknown as SalesOrder
    const saved = { items: [{ id: 'l1', catalog_item: { cost_price: '4' } }] } as unknown as SalesOrder
    expect(withSavedLines(loaded, saved)?.items[0].catalog_item).toEqual({ ...part, cost_price: '4' })
  })

  it('leaves the cache alone without a cached order or lines', () => {
    expect(withSavedLines(undefined, cached)).toBeUndefined()
    expect(withSavedLines(cached, {} as SalesOrder)).toBe(cached)
  })
})
