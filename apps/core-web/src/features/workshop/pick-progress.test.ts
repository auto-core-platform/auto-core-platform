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
    ['open when no line is staged', ['PENDING_PICK', null], { done: 0, total: 2, started: 0, state: 'open' }],
    ['partial when some lines are staged', ['STAGED', 'PENDING_PICK'], { done: 1, total: 2, started: 0, state: 'partial' }],
    ['ready when every line is staged or consumed', ['STAGED', 'CONSUMED'], { done: 2, total: 2, started: 0, state: 'ready' }],
    ['ignoring cancelled lines', ['STAGED', 'CANCELLED'], { done: 1, total: 1, started: 0, state: 'ready' }],
  ])('is %s', (_name, statuses, expected) => {
    expect(getPickStagingProgress(orderWith(statuses))).toEqual(expected)
  })
})

describe('getPickStagingProgress quantity (AUT-4076)', () => {
  const orderWithPicked = (statuses: string[], pickedQty: number) => {
    const order = orderWith(statuses)
    for (const item of order.tasks?.[0].lineItems ?? []) Object.assign(item, { qty: 3, pickedQty })
    return order
  }

  it('shows 2 of 3 for a lone line that is staged in part', () => {
    expect(getPickStagingProgress(orderWithPicked(['PENDING_PICK'], 2)).quantity).toEqual({ picked: 2, required: 3 })
  })

  it.each([
    ['a lone line', ['PENDING_PICK'], 1],
    ['several lines', ['PENDING_PICK', 'PENDING_PICK'], 2],
  ])('is partial when %s holds only part of its quantity (AUT-4093)', (_name, statuses, started) => {
    expect(getPickStagingProgress(orderWithPicked(statuses, 1))).toMatchObject({ done: 0, started, state: 'partial' })
  })

  it('does not count a fully staged line as started (AUT-4093)', () => {
    expect(getPickStagingProgress(orderWithPicked(['STAGED', 'PENDING_PICK'], 0))).toMatchObject({ done: 1, started: 0 })
  })

  it.each([
    ['nothing is picked', ['PENDING_PICK'], 0],
    ['the line is complete', ['STAGED'], 3],
    ['there are several lines', ['PENDING_PICK', 'PENDING_PICK'], 2],
  ])('shows no quantity when %s', (_name, statuses, pickedQty) => {
    expect(getPickStagingProgress(orderWithPicked(statuses, pickedQty)).quantity).toBeUndefined()
  })
})

describe('workshopKeys.pickShortages', () => {
  it('sits under the pick list key so pick and assignment invalidations refresh the badges', () => {
    expect(workshopKeys.pickShortages(['o1', 'o2']).slice(0, workshopKeys.pickList().length)).toEqual([
      ...workshopKeys.pickList(),
    ])
  })
})
