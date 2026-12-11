import { describe, expect, it } from 'vitest'
import type { WorkshopOrder } from '@/api/types'
import { workshopKeys } from '@/api/workshop'
import { getPickStagingProgress, selectPickQueueOrders, withoutPickProgressFilter } from './pick-progress'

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

describe('selectPickQueueOrders', () => {
  const partial = orderWith(['STAGED', 'PENDING_PICK'])
  const fresh = orderWith(['PENDING_PICK'])
  const done = orderWith(['STAGED'])

  it('keeps open and partial orders and drops fully staged ones without a facet', () => {
    expect(selectPickQueueOrders([partial, fresh, done], undefined)).toEqual([partial, fresh])
  })

  it('narrows to the selected states', () => {
    const open = [{ field: 'pickState', value: 'open' }]
    expect(selectPickQueueOrders([partial, fresh], open)).toEqual([fresh])
    expect(selectPickQueueOrders([partial, fresh], [{ field: 'pickState', value: 'open,partial' }])).toEqual([partial, fresh])
  })

  it('does not send the facet to the orders endpoint', () => {
    expect(withoutPickProgressFilter([{ field: 'pickState', value: 'open' }, { field: 'status', value: 'x' }])).toEqual([
      { field: 'status', value: 'x' },
    ])
  })
})

describe('workshopKeys.pickShortages', () => {
  it('sits under the pick list key so pick and assignment invalidations refresh the badges', () => {
    expect(workshopKeys.pickShortages(['o1', 'o2']).slice(0, workshopKeys.pickList().length)).toEqual([
      ...workshopKeys.pickList(),
    ])
  })
})
