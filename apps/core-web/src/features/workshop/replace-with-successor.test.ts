import { describe, expect, it } from 'vitest'
import type { PartSuccessor } from '@/api/workshop-part-successors'
import { buildApiLineItemsPayload } from '@/pages/workshop/hooks/useWorkshopTaskLineItems'
import { canReplaceWithSuccessor, replaceLineWithSuccessor } from './replace-with-successor'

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

describe('the saved successor line', () => {
  const payload = (old: Parameters<typeof replaceLineWithSuccessor>[0]) =>
    buildApiLineItemsPayload(replaceLineWithSuccessor(old, 'line-1', successor))

  it('keeps who pays the line and its customer share', () => {
    const goodwill = { ...line, costBearer: 'GOODWILL' as const, customerSharePct: 40 }
    const [next, untouched] = payload([goodwill, { ...line, id: 'line-2' }])
    expect(next).toMatchObject({ catalogItemId: 'b', costBearer: 'GOODWILL', customerSharePct: 40 })
    expect(untouched).not.toHaveProperty('costBearer')
  })

  it('sends no payer for a line that follows its task', () => {
    expect(payload([line])[0]).not.toHaveProperty('costBearer')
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

  it.each([{ priceSource: 'PACKAGE' }, { packageVersionId: 'v1' }, { packageGroupId: 'g1' }])(
    'leaves a package line alone (%o)',
    (marks) => {
      expect(canReplaceWithSuccessor({ type: 'PART', partExecutionStatus: 'PENDING_PICK', ...marks })).toBe(false)
    },
  )
})
