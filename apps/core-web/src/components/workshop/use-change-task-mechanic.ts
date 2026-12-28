import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useUpdateWorkshopTask } from '@/api/workshop'
import { requestEntityActionConfirm } from '@/features/actions/action-confirm-host'
import { runningLaborMechanic } from '@/features/workshop/labor-running'
import { getErrorMessage } from '@/lib/error-utils'

/**
 * AUT-4739: saves the own mechanic of a task (null = the mechanic of the order). Running time of another mechanic
 * is refused by the server; the office is asked and the change is repeated with `endOpenLabor`.
 */
export function useChangeTaskMechanic(workshopOrderId: string) {
  const { t } = useTranslation('workshop')
  const { mutateAsync, isPending, variables } = useUpdateWorkshopTask()

  const change = useCallback(
    async (taskId: string, mechanicId: string | null) => {
      const save = async (endOpenLabor?: true): Promise<void> => {
        try {
          await mutateAsync({ orderId: workshopOrderId, taskId, mechanicId, endOpenLabor })
          toast.success(t('taskList.mechanic.saved'))
        } catch (error: unknown) {
          const running = endOpenLabor ? null : runningLaborMechanic(error)
          if (running === null) {
            toast.error(getErrorMessage(error, t('taskList.mechanic.saveFailed')))
            return
          }
          requestEntityActionConfirm({
            title: t('orderDetail.laborRunning.title'),
            description: t('taskList.mechanic.runningBody', { name: running }),
            confirmLabel: t('taskList.mechanic.runningConfirm'),
            onConfirm: () => void save(true),
          })
        }
      }
      await save()
    },
    [mutateAsync, t, workshopOrderId],
  )

  return { change, pendingTaskId: isPending ? variables?.taskId : undefined }
}
