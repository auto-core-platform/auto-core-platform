import { describe, expect, it } from 'vitest'
import type { MechanicQueueItem } from '@/api/mechanic'
import { getMechanicQueueNews } from './mechanic-queue-news'

const item = (taskId: string, ...statuses: string[]) =>
  ({
    taskId,
    taskTitle: `Task ${taskId}`,
    partLines: statuses.map((partExecutionStatus) => ({ partExecutionStatus })),
  }) as unknown as MechanicQueueItem

describe('getMechanicQueueNews (AUT-3186)', () => {
  it('reports newly assigned work', () => {
    expect(getMechanicQueueNews([item('a')], [item('a'), item('b', 'STAGED')])).toEqual([
      { kind: 'newWork', taskId: 'b', title: 'Task b' },
    ])
  })

  it('reports parts that became staged', () => {
    expect(getMechanicQueueNews([item('a', 'REQUESTED')], [item('a', 'STAGED')])).toEqual([
      { kind: 'partsReady', taskId: 'a', title: 'Task a' },
    ])
  })

  it('stays quiet for removed work, received parts and an unchanged or empty queue', () => {
    expect(getMechanicQueueNews([item('a', 'STAGED'), item('b')], [item('a', 'CONSUMED')])).toEqual([])
    expect(getMechanicQueueNews([item('a', 'STAGED')], [item('a', 'STAGED')])).toEqual([])
    expect(getMechanicQueueNews([], [])).toEqual([])
  })
})
