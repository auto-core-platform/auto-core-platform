import { describe, expect, it } from 'vitest'
import { formatLineTotal, purchaseOrderLineTotal, purchaseOrderOpenValue, purchaseOrderTotal } from './purchase-order-total'

const lines = [
  { quantity: 8, quantity_received: 3, unit_cost: '67.00' },
  { quantity: '2', quantity_received: '2', unit_cost: 12.5 },
]

describe('purchase order value', () => {
  it('multiplies quantity by unit cost per line (8 x 67 = 536, not 53 x 67)', () => {
    expect(purchaseOrderLineTotal(lines[0])).toBe(536)
    expect(purchaseOrderLineTotal(lines[1])).toBe(25)
  })

  it('sums the net value of all lines', () => {
    expect(purchaseOrderTotal(lines)).toBe(561)
  })

  it('values only the undelivered quantity as open value', () => {
    expect(purchaseOrderOpenValue(lines)).toBe(335)
  })

  it('never values a missing cost as 0 and shows a dash', () => {
    expect(purchaseOrderLineTotal({ quantity: 3, quantity_received: 0, unit_cost: null })).toBeNull()
    expect(purchaseOrderLineTotal({ quantity: 3, quantity_received: 0 })).toBeNull()
    expect(formatLineTotal(null)).toBe('—')
    expect(formatLineTotal(0)).not.toBe('—')
    expect(purchaseOrderLineTotal({ quantity: 3, quantity_received: 0, unit_cost: 0 })).toBe(0)
  })

  it('treats an empty order as zero', () => {
    expect(purchaseOrderTotal([])).toBe(0)
    expect(purchaseOrderOpenValue([])).toBe(0)
  })

  it('never lets an over-delivered line reduce the open value', () => {
    expect(purchaseOrderOpenValue([{ quantity: 2, quantity_received: 5, unit_cost: 10 }])).toBe(0)
  })
})
