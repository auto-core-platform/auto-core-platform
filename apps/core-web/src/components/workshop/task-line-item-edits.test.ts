import { describe, expect, it } from 'vitest'
import type { CostBearer } from '@/api/types'
import { mergeLineItem, patchLineItem } from './task-line-item-edits'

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

describe('patchLineItem on a gross-priced line (AUT-3986)', () => {
  const line = { id: 'fee', unitPrice: 29.17, grossUnitPrice: 35, qty: 7 }

  it.each([
    [{ qty: 3 }, 35],
    [{ unitPrice: 29.17 }, 35],
    [{ unitPrice: 30 }, null],
  ])('patch %o keeps grossUnitPrice %s', (patch, expected) => {
    expect(patchLineItem([line], 'fee', patch)[0].grossUnitPrice).toBe(expected)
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

describe('mergeLineItem and the terms of a line (AUT-4074)', () => {
  const line: { id: string; type: 'PART'; itemNo: string; qty: number; unitPrice: number; lineDiscountPercent?: number; costBearer?: CostBearer } = {
    id: 'l-1', type: 'PART', itemNo: 'OF-1025', qty: 1, unitPrice: 10,
  }
  const next = { ...line, id: 'l-2' }

  it('raises the quantity at the same price', () => {
    const { items, mergedId, mergedQty } = mergeLineItem([line], next)
    expect({ mergedId, mergedQty }).toEqual({ mergedId: 'l-1', mergedQty: 2 })
    expect(items).toEqual([{ ...line, qty: 2 }])
  })

  it('raises the quantity when both lines have the same discount', () => {
    const merged = mergeLineItem([{ ...line, lineDiscountPercent: 20 }], { ...next, lineDiscountPercent: 20 })
    expect(merged.mergedQty).toBe(2)
  })

  it.each([
    ['a discount on the saved line only', { lineDiscountPercent: 10 }, {}],
    ['another price', {}, { unitPrice: 85 }],
    ['another discount', {}, { lineDiscountPercent: 10 }],
    ['another payer on the saved line', { costBearer: 'WARRANTY' }, {}],
    ['another payer on the new line', {}, { costBearer: 'GOODWILL' }],
  ] as Array<[string, Partial<typeof line>, Partial<typeof line>]>)('adds its own line for %s', (_name, stored, added) => {
    const existing = { ...line, ...stored }
    const other = { ...next, ...added }
    expect(mergeLineItem([existing], other)).toEqual({ items: [existing, other], mergedId: null })
  })

  it('takes the task payer for a line without its own', () => {
    expect(mergeLineItem([{ ...line, costBearer: 'WARRANTY' }], next, 'WARRANTY').mergedId).toBe('l-1')
    expect(mergeLineItem([{ ...line, costBearer: 'CUSTOMER' }], next, 'WARRANTY').mergedId).toBeNull()
  })
})
