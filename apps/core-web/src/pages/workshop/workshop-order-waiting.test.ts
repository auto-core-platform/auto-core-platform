import { describe, expect, it } from 'vitest'
import type { WorkshopOrder } from '@/api/types'
import { workshopWaitingStates } from './workshop-order-waiting'

const order = (status: string, taskStates: string[]) =>
  ({ status, tasks: taskStates.map((state) => ({ status: state })) }) as unknown as Pick<WorkshopOrder, 'status' | 'tasks'>

describe('workshopWaitingStates (AUT-2034)', () => {
  it('WHEN a live order has tasks waiting for parts and customer THEN both are listed once, parts first', () => {
    expect(workshopWaitingStates(order('IN_PROGRESS', ['WAITING_CUSTOMER', 'WAITING_PARTS', 'WAITING_PARTS']))).toEqual([
      'WAITING_PARTS',
      'WAITING_CUSTOMER',
    ])
  })

  it('WHEN no task waits THEN nothing is listed', () => {
    expect(workshopWaitingStates(order('IN_PROGRESS', ['PAUSED', 'DONE']))).toEqual([])
  })

  it('WHEN the order is finished THEN leftover waiting tasks are not shown', () => {
    expect(workshopWaitingStates(order('COMPLETED', ['WAITING_PARTS']))).toEqual([])
  })
})
