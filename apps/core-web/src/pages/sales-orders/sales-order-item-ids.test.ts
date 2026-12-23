import { describe, expect, it } from 'vitest'
import { attachSavedItemIds, payloadKey } from './sales-order-item-ids'

const row = (description: string, extra = {}) => ({
  description,
  catalog_item_id: `c-${description}`,
  quantity: 1,
  unit_price: 10,
  tax_rate: 20,
  ...extra,
})

describe('attachSavedItemIds', () => {
  it('maps response ids onto the saved rows by position', () => {
    const saved = [row('A'), row('B')]
    const result = attachSavedItemIds(saved, saved, [{ id: 'i1' }, { id: 'i2' }])
    expect(result).toEqual([
      { index: 0, id: 'i1' },
      { index: 1, id: 'i2' },
    ])
  })

  it('keeps existing ids and returns nothing when nothing changes', () => {
    const rows = [row('A', { order_item_id: 'i1' })]
    expect(attachSavedItemIds(rows, rows, [{ id: 'i1' }])).toEqual([])
  })

  it('skips rows that changed or were removed while saving', () => {
    const saved = [row('A'), row('B')]
    const current = [row('B')]
    expect(attachSavedItemIds(saved, current, [{ id: 'i1' }, { id: 'i2' }])).toEqual([])
  })
})

describe('payloadKey', () => {
  it('ignores key order and still tells different content apart (AUT-3361)', () => {
    const stored = payloadKey({ items: [{ quantity: 1, id: 'i1' }] })
    expect(payloadKey({ items: [{ id: 'i1', quantity: 1 }] })).toBe(stored)
    expect(payloadKey({ items: [{ id: 'i1', quantity: 2 }] })).not.toBe(stored)
  })
})
