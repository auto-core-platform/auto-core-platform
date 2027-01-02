import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useOpenPickerlWorkshopOrder } from '@/api/vehicles'
import { useUpdateWorkshopTask } from '@/api/workshop'
import { askForRepairOrderWaiver } from '@/features/workshop/repair-order/ask-repair-order-waiver'
import { getErrorMessage } from '@/lib/error-utils'

/** AUT-1808: the open §57a order of a vehicle, the task a new Pickerl record belongs to, and completing that task. */
export function useRecordPickerlOrderLink(vehicleId: string, open: boolean, workshopTaskId?: string) {
  const { t } = useTranslation('vehicles')
  const updateTask = useUpdateWorkshopTask()
  const openOrderQuery = useOpenPickerlWorkshopOrder(vehicleId, open)
  const [markTaskDone, setMarkTaskDone] = useState(true)
  useEffect(() => {
    if (open) setMarkTaskDone(true)
  }, [open])

  const found = openOrderQuery.data
  // With a known task (completion flow) only the order that owns that task may be offered.
  const matchesTask = !workshopTaskId || found?.pickerl_task_id === workshopTaskId
  // AUT-1807: an order at another site cannot be opened or completed from the active site, so it is never offered.
  const openOrder = found?.pickerl_task_id && matchesTask && found.is_active_site !== false ? found : null
  const canMarkDone = Boolean(openOrder && openOrder.pickerl_task_status !== 'DONE')

  async function completeTaskIfChosen() {
    if (!openOrder?.pickerl_task_id || !canMarkDone || !markTaskDone) return
    try {
      await updateTask.mutateAsync({ orderId: openOrder.id, taskId: openOrder.pickerl_task_id, status: 'DONE' })
    } catch (error) {
      if (askForRepairOrderWaiver(error, openOrder.id, () => void completeTaskIfChosen())) return
      toast.error(getErrorMessage(error, t('recordPickerlDialog.taskCompleteFailed')))
    }
  }

  return {
    openOrder,
    canMarkDone,
    markTaskDone,
    setMarkTaskDone,
    linkedTaskId: workshopTaskId ?? openOrder?.pickerl_task_id ?? undefined,
    completeTaskIfChosen,
  }
}
