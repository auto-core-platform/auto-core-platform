import { describe, expect, it } from 'vitest'
import type { WorkshopOrder } from '@/api/types'
import { getPickProgress, selectPickQueueOrders, withoutPickProgressFilter } from './pick-progress'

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

describe('getPickProgress', () => {
  it('is open when no line is staged', () => {
    expect(getPickProgress(orderWith(['PENDING_PICK', null]))).toEqual({ done: 0, total: 2, state: 'open' })
  })

  it('is partial when some lines are staged or consumed', () => {
    expect(getPickProgress(orderWith(['STAGED', 'PENDING_PICK']))).toEqual({ done: 1, total: 2, state: 'partial' })
  })

  it('is ready when every line is staged or consumed', () => {
    expect(getPickProgress(orderWith(['STAGED', 'CONSUMED'])).state).toBe('ready')
  })

  it('ignores cancelled lines', () => {
    expect(getPickProgress(orderWith(['STAGED', 'CANCELLED']))).toEqual({ done: 1, total: 1, state: 'ready' })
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
