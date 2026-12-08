import { describe, expect, it } from 'vitest'
import { inventoryListReturnState, resolveInventoryListReturn } from './inventory-list-return'

describe('inventory list return', () => {
  it('keeps search and filters of the list URL', () => {
    const state = inventoryListReturnState({ pathname: '/inventory', search: '?filter_name=OF-1007' })
    expect(resolveInventoryListReturn(state)).toBe('/inventory?filter_name=OF-1007')
  })

  it.each([undefined, null, {}, { listReturnTo: 42 }, { listReturnTo: 'https://evil.example' }, { listReturnTo: '//evil.example' }, { listReturnTo: '/inventoryx' }, { listReturnTo: '/accounting' }])(
    'falls back to /inventory for %j',
    (state) => {
      expect(resolveInventoryListReturn(state)).toBe('/inventory')
    },
  )
})
