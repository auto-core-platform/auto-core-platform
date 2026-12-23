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

describe('mergeLineItem and a chosen labor time (AUT-4329)', () => {
  const line = { id: 'l-1', type: 'LABOR' as const, itemNo: 'BRK', qty: 1, unitPrice: 90 }

  it('keeps a chosen time on its own line', () => {
    const next = { ...line, id: 'l-2', standardTimeSource: 'CHOSEN' }
    expect(mergeLineItem([line], next)).toEqual({ items: [line, next], mergedId: null })
  })

  it('adds no later vehicle or general time to a chosen line', () => {
    const chosen = { ...line, standardTimeSource: 'CHOSEN' }
    const next = { ...line, id: 'l-2', standardTimeSource: 'VEHICLE' }
    expect(mergeLineItem([chosen], next)).toEqual({ items: [chosen, next], mergedId: null })
  })
})
