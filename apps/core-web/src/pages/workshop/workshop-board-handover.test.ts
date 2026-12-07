import { describe, expect, it } from 'vitest'
import type { BoardOrder } from '@/api/workshop'
import { findForeignTaskMechanicNames, findStartedTaskTitles } from './workshop-board-handover'

function order(tasks: Partial<BoardOrder['tasks'][number]>[], mechanicId: string | null = 'm1'): BoardOrder {
  return {
    id: 'o1',
    mechanicId,
    tasks: tasks.map((task, index) => ({
      id: `t${index}`,
      title: `Task ${index}`,
      status: 'NOT_STARTED',
      mechanicId: null,
      lineItems: [],
      ...task,
    })),
  } as unknown as BoardOrder
}

describe('findStartedTaskTitles', () => {
  it('lists started tasks that follow the order when the mechanic changes', () => {
    const o = order([{ status: 'IN_PROGRESS' }, { status: 'NOT_STARTED' }])
    expect(findStartedTaskTitles(o, { orderId: 'o1', mechanicId: 'm2' })).toEqual(['Task 0'])
    expect(findStartedTaskTitles(o, { orderId: 'o1', mechanicId: null })).toEqual(['Task 0'])
  })

  it('ignores bay moves, the same mechanic and tasks with their own mechanic', () => {
    const o = order([{ status: 'IN_PROGRESS', mechanicId: 'm3' }, { status: 'IN_PROGRESS' }])
    expect(findStartedTaskTitles(o, { orderId: 'o1', bayId: 'b1' })).toEqual([])
    expect(findStartedTaskTitles(o, { orderId: 'o1', mechanicId: 'm1' })).toEqual([])
    expect(findStartedTaskTitles(o, { orderId: 'o1', mechanicId: 'm2' })).toEqual(['Task 1'])
    expect(findStartedTaskTitles(undefined, { orderId: 'o1', mechanicId: 'm2' })).toEqual([])
  })
})

describe('findForeignTaskMechanicNames', () => {
  it('names mechanics other than the order mechanic once', () => {
    const o = order([{ mechanicId: 'm2' }, { mechanicId: 'm2' }, { mechanicId: 'm1' }, { mechanicId: null }])
    expect(findForeignTaskMechanicNames(o, new Map([['m2', 'Florian']]), '?')).toEqual(['Florian'])
    expect(findForeignTaskMechanicNames(order([]), new Map(), '?')).toEqual([])
    expect(findForeignTaskMechanicNames(order([{ mechanicId: 'gone' }]), new Map(), '?')).toEqual(['?'])
  })
})
