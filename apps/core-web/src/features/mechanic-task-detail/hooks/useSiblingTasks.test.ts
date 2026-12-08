import { describe, expect, it } from 'vitest'
import type { MechanicQueueItem } from '@/api/mechanic'
import { selectOpenSiblingTasks } from './useSiblingTasks'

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
