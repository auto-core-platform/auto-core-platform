import { toast } from 'sonner'
import { useReorderWorkshopTasks } from '@/api/workshop/sorting'
import { movedIds, type MoveDirection } from '@/features/workshop/move-item'
import { getErrorMessage } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'

/** AUT-4061: one place up or down for a task; also the run of the Cmd+K entries. */
export function useChangeTaskOrder(orderId: string, taskIds: string[]) {
  const reorder = useReorderWorkshopTasks()
  const move = async (taskId: string, direction: MoveDirection) => {
    const next = movedIds(taskIds, taskId, direction)
    if (!next) return
    try {
      await reorder.mutateAsync({ orderId, taskIds: next })
    } catch (error) {
      toast.error(getErrorMessage(error, i18n.t('workshop:sort.failed')))
    }
  }
  return { move, isPending: reorder.isPending }
}
