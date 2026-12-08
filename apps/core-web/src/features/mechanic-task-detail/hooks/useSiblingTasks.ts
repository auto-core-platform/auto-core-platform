import { useMechanicQueue, type MechanicQueueItem } from '@/api/mechanic'

type SiblingScope = { taskId: string; orderId: string }

/** Open tasks of the same order, in order sequence. The queue only holds the signed-in mechanic's own tasks (tenant-scoped). */
export function selectOpenSiblingTasks(items: MechanicQueueItem[], { taskId, orderId }: SiblingScope): MechanicQueueItem[] {
  return items
    .filter((item) => item.orderId === orderId && item.taskId !== taskId && item.taskStatus !== 'DONE')
    .sort((a, b) => a.sequence - b.sequence)
}

/** `ready` is false until the queue has loaded: an empty list must not be read as "no more tasks" before that. */
export function useSiblingTasks(scope: SiblingScope): { siblings: MechanicQueueItem[]; ready: boolean } {
  const { data, isSuccess } = useMechanicQueue()
  return { siblings: selectOpenSiblingTasks(data?.data ?? [], scope), ready: isSuccess }
}
