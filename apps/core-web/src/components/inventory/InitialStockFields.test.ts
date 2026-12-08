import { describe, expect, it } from 'vitest'

import { parseInitialStock } from './InitialStockFields'

describe('parseInitialStock', () => {
  it('treats an untouched section as no opening stock', () => {
    expect(parseInitialStock({ locationId: '', quantity: '' })).toBeNull()
  })

  it('returns bin and numeric quantity when both are given', () => {
    expect(parseInitialStock({ locationId: 'bin-1', quantity: '2' })).toEqual({ locationId: 'bin-1', quantity: 2 })
  })

  it.each([
    { locationId: 'bin-1', quantity: '' },
    { locationId: '', quantity: '2' },
    { locationId: 'bin-1', quantity: '0' },
    { locationId: 'bin-1', quantity: '-1' },
  ])('flags %o as incomplete', (draft) => {
    expect(parseInitialStock(draft)).toBe('incomplete')
  })
})
