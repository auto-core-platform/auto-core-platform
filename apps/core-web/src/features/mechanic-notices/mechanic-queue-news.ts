import type { MechanicQueueItem } from '@/api/mechanic'

export type MechanicQueueNews = {
  kind: 'newWork' | 'partsReady'
  taskId: string
  title: string
}

const stagedCount = (item: MechanicQueueItem) =>
  item.partLines.filter((line) => line.partExecutionStatus === 'STAGED').length

/** What appeared between two queue answers: newly assigned tasks, and tasks with more parts staged than before. */
export function getMechanicQueueNews(
  previous: readonly MechanicQueueItem[],
  next: readonly MechanicQueueItem[],
): MechanicQueueNews[] {
  const before = new Map(previous.map((item) => [item.taskId, stagedCount(item)]))
  return next.flatMap((item): MechanicQueueNews[] => {
    const staged = before.get(item.taskId)
    const news = { taskId: item.taskId, title: item.taskTitle }
    if (staged === undefined) return [{ kind: 'newWork', ...news }]
    return stagedCount(item) > staged ? [{ kind: 'partsReady', ...news }] : []
  })
}
