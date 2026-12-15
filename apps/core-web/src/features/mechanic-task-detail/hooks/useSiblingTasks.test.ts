import { describe, expect, it } from 'vitest'
import type { MechanicQueueItem } from '@/api/mechanic'
import { pickNextTask, selectOpenSiblingTasks } from './useSiblingTasks'

const item = (overrides: Partial<MechanicQueueItem>): MechanicQueueItem =>
  ({
    taskId: 't',
    taskTitle: 'Task',
    taskStatus: 'NOT_STARTED',
    orderId: 'order-1',
    orderNumber: 'WO-1',
    vehicle: { id: 'v1', make: 'Audi', model: 'A4', year: 2020 },
    sequence: 1,
    partLines: [],
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }) as MechanicQueueItem

describe('selectOpenSiblingTasks', () => {
  const scope = { taskId: 'a', orderId: 'order-1' }

  it('keeps open tasks of the same order in sequence, without the current task', () => {
    const result = selectOpenSiblingTasks(
      [
        item({ taskId: 'c', sequence: 3 }),
        item({ taskId: 'a', sequence: 1 }),
        item({ taskId: 'b', sequence: 2, taskStatus: 'PAUSED' }),
      ],
      scope,
    )
    expect(result.map((r) => r.taskId)).toEqual(['b', 'c'])
  })

  it('drops finished tasks and tasks of other orders', () => {
    const result = selectOpenSiblingTasks(
      [item({ taskId: 'b', taskStatus: 'DONE' }), item({ taskId: 'x', orderId: 'order-2' })],
      scope,
    )
    expect(result).toEqual([])
  })
})

describe('pickNextTask', () => {
  it('prefers a startable task over one waiting for parts', () => {
    const waiting = item({ taskId: 'w', taskStatus: 'WAITING_PARTS', sequence: 1 })
    const ready = item({ taskId: 'r', taskStatus: 'NOT_STARTED', sequence: 2 })
    expect(pickNextTask([waiting, ready])?.taskId).toBe('r')
  })

  it('prefers a task without open parts over one with open parts', () => {
    const openLine = { partExecutionStatus: 'REQUESTED', blocksCompletion: true }
    const missing = item({ taskId: 'm', sequence: 1, partLines: [openLine] as MechanicQueueItem['partLines'] })
    const ready = item({ taskId: 'r', sequence: 2 })
    expect(pickNextTask([missing, ready])?.taskId).toBe('r')
    expect(pickNextTask([missing])?.taskId).toBe('m')
  })

  it('falls back to the first task, and to nothing for an empty list', () => {
    const waiting = item({ taskId: 'w', taskStatus: 'WAITING_CUSTOMER' })
    expect(pickNextTask([waiting])?.taskId).toBe('w')
    expect(pickNextTask([])).toBeUndefined()
  })
})
