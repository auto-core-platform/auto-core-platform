import { describe, expect, it } from 'vitest'

import { parseInitialStock } from './InitialStockFields'

describe('parseInitialStock', () => {
  it('treats an untouched section as no opening stock', () => {
    expect(parseInitialStock({ locationId: '', quantity: '' })).toBeNull()
  })

  it('returns bin and numeric quantity when both are given', () => {
    expect(parseInitialStock({ locationId: 'bin-1', quantity: '2' })).toEqual({
      initial_stock: { locationId: 'bin-1', quantity: 2 },
    })
  })

  it.each([
    [{ locationId: 'bin-1', quantity: '' }, { quantity: true }],
    [{ locationId: '', quantity: '2' }, { bin: true }],
    [{ locationId: 'bin-1', quantity: '0' }, { quantity: true }],
    [{ locationId: 'bin-1', quantity: '-1' }, { quantity: true }],
  ])('marks the missing field for %o', (draft, errors) => {
    expect(parseInitialStock(draft)).toEqual({ errors })
  })
})
