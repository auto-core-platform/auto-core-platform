import { describe, expect, it } from 'vitest'
import type { WorkshopOrder } from '@/api/types'
import { workshopKeys } from '@/api/workshop'
import { getPickStagingProgress } from './pick-progress'

function orderWith(statuses: Array<string | null>): WorkshopOrder {
  return {
    id: 'o1',
    status: 'IN_PROGRESS',
    tasks: [
      {
        id: 't1',
        title: 'Service',
        lineItems: statuses.map((partExecutionStatus, index) => ({
          id: `l${index}`,
          type: 'PART',
          catalogItemId: `c${index}`,
          itemNo: `P-${index}`,
          description: 'Part',
          qty: 2,
          unitPrice: 10,
          partExecutionStatus,
        })),
      },
    ],
  } as unknown as WorkshopOrder
}

describe('getPickStagingProgress', () => {
  it.each([
    ['open when no line is staged', ['PENDING_PICK', null], { done: 0, total: 2, state: 'open' }],
    ['partial when some lines are staged', ['STAGED', 'PENDING_PICK'], { done: 1, total: 2, state: 'partial' }],
    ['ready when every line is staged or consumed', ['STAGED', 'CONSUMED'], { done: 2, total: 2, state: 'ready' }],
    ['ignoring cancelled lines', ['STAGED', 'CANCELLED'], { done: 1, total: 1, state: 'ready' }],
  ])('is %s', (_name, statuses, expected) => {
    expect(getPickStagingProgress(orderWith(statuses))).toEqual(expected)
  })
})

describe('workshopKeys.pickShortages', () => {
  it('sits under the pick list key so pick and assignment invalidations refresh the badges', () => {
    expect(workshopKeys.pickShortages(['o1', 'o2']).slice(0, workshopKeys.pickList().length)).toEqual([
      ...workshopKeys.pickList(),
    ])
  })
})
