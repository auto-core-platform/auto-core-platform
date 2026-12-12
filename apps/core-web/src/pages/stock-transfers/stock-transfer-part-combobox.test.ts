import { describe, expect, it } from 'vitest'
import { nextActiveIndex, resolveEnterPick } from './stock-transfer-part-combobox'

const a = { id: '1', sku: 'OF-1007', name: 'Ölfilter' }
const b = { id: '2', sku: 'OF-1007-MAH', name: 'Ölfilter Mahle' }
const c = { id: '3', sku: 'WB-1', name: 'Wischer' }

describe('nextActiveIndex', () => {
  it('moves down and wraps to the first result', () => {
    expect(nextActiveIndex(-1, 'ArrowDown', 3)).toBe(0)
    expect(nextActiveIndex(0, 'ArrowDown', 3)).toBe(1)
    expect(nextActiveIndex(2, 'ArrowDown', 3)).toBe(0)
  })
  it('moves up and wraps to the last result', () => {
    expect(nextActiveIndex(-1, 'ArrowUp', 3)).toBe(2)
    expect(nextActiveIndex(0, 'ArrowUp', 3)).toBe(2)
    expect(nextActiveIndex(2, 'ArrowUp', 3)).toBe(1)
  })
  it('stays unselected without results', () => {
    expect(nextActiveIndex(0, 'ArrowDown', 0)).toBe(-1)
  })
})

describe('resolveEnterPick', () => {
  it('takes the highlighted result', () => {
    expect(resolveEnterPick([a, b, c], 2, 'x')).toBe(c)
  })
  it('takes the only result', () => {
    expect(resolveEnterPick([b], -1, 'mahle')).toBe(b)
  })
  it('takes the exact part number among several results (scanner)', () => {
    expect(resolveEnterPick([b, a], -1, ' of-1007 ')).toBe(a)
  })
  it('takes nothing when the match is ambiguous or empty', () => {
    expect(resolveEnterPick([a, b], -1, 'of')).toBeUndefined()
    expect(resolveEnterPick([], -1, 'of')).toBeUndefined()
  })
})
