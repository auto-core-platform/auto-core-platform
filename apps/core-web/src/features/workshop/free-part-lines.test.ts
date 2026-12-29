import { describe, expect, it } from 'vitest'
import type { WorkshopOrder } from '@/api/types'
import { getFreePartLines } from './free-part-lines'
import { isWorkshopOrderPickEligible } from './pick-utils'

const part = { type: 'PART', itemNo: '', description: 'Keilriemen', qty: 1, unitPrice: 10 }
const staged = { ...part, id: 'cat', catalogItemId: 'c-1', partExecutionStatus: 'STAGED' }
const advisor = { ...part, id: 'free', catalogItemId: null, partExecutionStatus: null }

function order(...lineItems: object[]): WorkshopOrder {
  return { id: 'o1', status: 'IN_PROGRESS', tasks: [{ id: 't1', title: 'Service', lineItems }] } as unknown as WorkshopOrder
}

describe('free-text parts in the pick queue (AUT-4089)', () => {
  it('lists advisor lines and mechanic requests without an article', () => {
    const mechanic = { ...advisor, id: 'req', partExecutionStatus: 'REQUESTED' }
    expect(getFreePartLines(order(staged, advisor, mechanic)).map((line) => line.lineItemId)).toEqual(['free', 'req'])
  })

  it.each([
    ['excluded lines', { pickExcluded: true }],
    ['cancelled lines', { partExecutionStatus: 'CANCELLED' }],
    ['standard fees', { standardFeeId: 'fee-1' }],
    ['cost and labour lines', { type: 'FEE' }],
    ['lines without quantity', { qty: 0 }],
  ])('leaves out %s', (_name, patch) => {
    expect(getFreePartLines(order({ ...advisor, ...patch }))).toEqual([])
  })

  it('opens the drawer for an order with only free parts, and shows no lines for an empty order', () => {
    expect(isWorkshopOrderPickEligible(order(advisor))).toBe(true)
    expect(isWorkshopOrderPickEligible(order())).toBe(false)
  })
})
