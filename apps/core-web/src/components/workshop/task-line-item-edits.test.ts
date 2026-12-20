import { describe, expect, it } from 'vitest'
import { mergeLineItem } from './task-line-item-edits'

const base = { type: 'PART' as const, itemNo: 'X-1', unitPrice: 1 }

describe('mergeLineItem with cancelled lines', () => {
  it('adds a new line when only a cancelled line has the same item number', () => {
    const cancelled = { ...base, id: 'old', qty: 0, partExecutionStatus: 'CANCELLED' }
    const next = { ...base, id: 'new', qty: 2 }
    const { items, mergedId } = mergeLineItem([cancelled], next)
    expect(mergedId).toBeNull()
    expect(items).toEqual([cancelled, next])
  })

  it('still merges into a live line', () => {
    const live = { ...base, id: 'live', qty: 1 }
    const { items, mergedId } = mergeLineItem([live], { ...base, id: 'new', qty: 2 })
    expect(mergedId).toBe('live')
    expect(items[0].qty).toBe(3)
  })
})
