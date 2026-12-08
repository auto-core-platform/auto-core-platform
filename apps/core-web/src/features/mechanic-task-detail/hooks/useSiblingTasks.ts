import { useMechanicQueue, type MechanicQueueItem } from '@/api/mechanic'

type SiblingScope = { taskId: string; orderId: string }

/** Open tasks of the same order, in order sequence. The queue only holds the signed-in mechanic's own tasks (tenant-scoped). */
export function selectOpenSiblingTasks(items: MechanicQueueItem[], { taskId, orderId }: SiblingScope): MechanicQueueItem[] {
  return items
    .filter((item) => item.orderId === orderId && item.taskId !== taskId && item.taskStatus !== 'DONE')
    .sort((a, b) => a.sequence - b.sequence)
}

export function useSiblingTasks(scope: SiblingScope): MechanicQueueItem[] {
  const { data } = useMechanicQueue()
  return selectOpenSiblingTasks(data?.data ?? [], scope)
}
