import { useMechanicQueue, type MechanicQueueItem } from '@/api/mechanic'
import { getMechanicQueuePartsReadiness } from '@/pages/mechanic/mechanic-queue-view'

type SiblingScope = { taskId: string; orderId: string }

/** Open tasks of the same order, in order sequence. The queue only holds the signed-in mechanic's own tasks (tenant-scoped). */
export function selectOpenSiblingTasks(items: MechanicQueueItem[], { taskId, orderId }: SiblingScope): MechanicQueueItem[] {
  return items
    .filter((item) => item.orderId === orderId && item.taskId !== taskId && item.taskStatus !== 'DONE')
    .sort((a, b) => a.sequence - b.sequence)
}

const isStartable = (s: MechanicQueueItem) => s.taskStatus === 'NOT_STARTED' || s.taskStatus === 'PAUSED'

/** Number of parts still missing for a task (0 = nothing open). Same rule as the queue card. */
export function openPartsCount(item: MechanicQueueItem): number {
  const readiness = getMechanicQueuePartsReadiness(item)
  return readiness.kind === 'open' ? readiness.count : 0
}

/** The task to offer first: parts ready before parts missing, then startable before tasks waiting for the customer. */
export function pickNextTask(siblings: MechanicQueueItem[]): MechanicQueueItem | undefined {
  const rank = (s: MechanicQueueItem) => (openPartsCount(s) > 0 ? 2 : 0) + (isStartable(s) ? 0 : 1)
  return siblings.reduce<MechanicQueueItem | undefined>((best, s) => (!best || rank(s) < rank(best) ? s : best), undefined)
}

/** `ready` is false until the queue has loaded: an empty list must not be read as "no more tasks" before that. */
export function useSiblingTasks(scope: SiblingScope): { siblings: MechanicQueueItem[]; ready: boolean } {
  const { data, isSuccess } = useMechanicQueue()
  return { siblings: selectOpenSiblingTasks(data?.data ?? [], scope), ready: isSuccess }
}
