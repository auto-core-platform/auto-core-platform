import { describe, expect, it } from 'vitest'
import type { PartSuccessor } from '@/api/workshop-part-successors'
import { canReplaceWithSuccessor, replaceLineWithSuccessor, successorPayload } from './replace-with-successor'

const successor = {
  id: 'b',
  catalogItemId: 'b',
  supplierPartNumber: '06J-115-561-B',
  description: 'Ölfilter',
  brand: null,
  retailPrice: 14,
} as PartSuccessor

const line = { id: 'line-1', type: 'PART' as const, itemNo: '06J-115-403-C', description: 'Ölfilter', qty: 2, unitPrice: 12, catalogItemId: 'c' }

describe('replaceLineWithSuccessor', () => {
  it('puts the successor in the old line place as a new, server-priced line', () => {
    const other = { ...line, id: 'line-2', catalogItemId: 'z' }
    const [next, untouched] = replaceLineWithSuccessor([line, other], 'line-1', successor)
    expect(next).toMatchObject({ itemNo: '06J-115-561-B', catalogItemId: 'b', qty: 2, unitPrice: 14, priceSource: 'COMMON_PRICE' })
    expect(next.id).toBeUndefined()
    expect(untouched).toBe(other)
  })

  it('keeps a price set by hand', () => {
    const [next] = replaceLineWithSuccessor([{ ...line, priceSource: 'MANUAL' }], 'line-1', successor)
    expect(next).toMatchObject({ unitPrice: 12, priceSource: 'MANUAL' })
  })
})

describe('successorPayload', () => {
  it('keeps who pays the line and its customer share on the new line', () => {
    const goodwill = { ...line, costBearer: 'GOODWILL' as const, customerSharePct: 40 }
    const saved = { ...line, id: 'line-2' }
    const [next, untouched] = successorPayload([goodwill, saved], 'line-1', successor)
    expect(next).toMatchObject({ catalogItemId: 'b', costBearer: 'GOODWILL', customerSharePct: 40 })
    expect(untouched).not.toHaveProperty('costBearer')
  })

  it('sends no payer for a line that follows its task', () => {
    const [next] = successorPayload([line], 'line-1', successor)
    expect(next).not.toHaveProperty('costBearer')
  })
})

describe('canReplaceWithSuccessor', () => {
  it('allows an untouched part line only', () => {
    expect(canReplaceWithSuccessor({ type: 'PART', partExecutionStatus: 'PENDING_PICK' })).toBe(true)
    expect(canReplaceWithSuccessor({ type: 'PART', partExecutionStatus: 'STAGED' })).toBe(false)
    expect(canReplaceWithSuccessor({ type: 'PART', stagedQty: 1 })).toBe(false)
    expect(canReplaceWithSuccessor({ type: 'PART', onOrderQty: 1 })).toBe(false)
    expect(canReplaceWithSuccessor({ type: 'LABOR' })).toBe(false)
  })
})
