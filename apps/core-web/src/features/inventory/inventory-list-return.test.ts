import { describe, expect, it } from 'vitest'
import { resolveInventoryListReturn } from './inventory-list-return'

describe('inventory list return', () => {
  it('keeps search and filters of the list URL', () => {
    expect(resolveInventoryListReturn({ listReturnTo: '/inventory?filter_name=OF-1007' })).toBe('/inventory?filter_name=OF-1007')
  })

  it.each([undefined, null, {}, { listReturnTo: 42 }, { listReturnTo: 'https://evil.example' }, { listReturnTo: '//evil.example' }, { listReturnTo: '/inventoryx' }, { listReturnTo: '/accounting' }])(
    'falls back to /inventory for %j',
    (state) => {
      expect(resolveInventoryListReturn(state)).toBe('/inventory')
    },
  )
})
