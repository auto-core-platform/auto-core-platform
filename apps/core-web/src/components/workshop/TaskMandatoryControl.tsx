import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import type { WorkshopTask } from '@/api/types'
import { useUpdateWorkshopTask } from '@/api/workshop'
import { Checkbox } from '@/components/ui/checkbox'
import { canManageWorkshopTasks } from '@/features/actions/action-role-predicates'
import { useActionAccess } from '@/features/actions/use-action-access'
import { formatDate } from '@/lib/format'
import { getErrorMessage } from '@/lib/error-utils'

type TaskMandatoryControlProps = {
  workshopOrderId: string
  task: WorkshopTask
  readOnly: boolean
}

/** AUT-3886: whether the customer may decline this task on its own, and when a customer did. */
export function TaskMandatoryControl({ workshopOrderId, task, readOnly }: TaskMandatoryControlProps) {
  const { t } = useTranslation('workshop')
  const updateTask = useUpdateWorkshopTask()
  const access = useActionAccess()

  if (task.customer_declined_at) {
    return (
      <p className="text-sm font-medium text-muted-foreground" data-testid={`task-declined-${task.id}`}>
        {t('taskList.customerDeclined', { date: formatDate(task.customer_declined_at) })}
      </p>
    )
  }
  if (!canManageWorkshopTasks(access)) return null

  const change = async (isMandatory: boolean) => {
    try {
      await updateTask.mutateAsync({ orderId: workshopOrderId, taskId: task.id, isMandatory })
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('taskList.mandatorySaveFailed')))
    }
  }

  return (
    <label htmlFor={`task-mandatory-${task.id}`} className="flex min-h-11 items-center gap-3 text-sm">
      <Checkbox
        id={`task-mandatory-${task.id}`}
        className="h-6 w-6"
        checked={task.is_mandatory === true}
        disabled={readOnly || updateTask.isPending}
        onCheckedChange={(value) => void change(value === true)}
      />
      <span>{t('taskList.mandatoryLabel')}</span>
    </label>
  )
}
