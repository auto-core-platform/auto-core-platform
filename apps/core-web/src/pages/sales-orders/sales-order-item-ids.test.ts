import { describe, expect, it } from 'vitest'
import { attachSavedItemIds } from './sales-order-item-ids'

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
    expect(result?.map((r) => r.order_item_id)).toEqual(['i1', 'i2'])
  })

  it('keeps existing ids and returns null when nothing changes', () => {
    const rows = [row('A', { order_item_id: 'i1' })]
    expect(attachSavedItemIds(rows, rows, [{ id: 'i1' }])).toBeNull()
  })

  it('skips rows that changed or were removed while saving', () => {
    const saved = [row('A'), row('B')]
    const current = [row('B')]
    expect(attachSavedItemIds(saved, current, [{ id: 'i1' }, { id: 'i2' }])).toBeNull()
  })
})
