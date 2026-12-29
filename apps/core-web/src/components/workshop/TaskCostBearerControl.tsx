import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import type { CostBearer, WorkshopTask } from '@/api/types'
import { useUpdateWorkshopTask } from '@/api/workshop'
import { useFinanceSettings } from '@/api/useFinance'
import { InfoHint } from '@/components/ui/info-hint'
import { TaskPayerControl } from '@/components/workshop/TaskPayerControl'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TASK_COST_BEARERS as COST_BEARERS } from '@/features/actions/task-cost-bearer-actions'
import { hasThirdPartyWork } from '@/features/actions/third-party-work'
import { getErrorMessage } from '@/lib/error-utils'
import { TASK_FACT_LABEL } from './task-detail-look'

type TaskCostBearerControlProps = {
  workshopOrderId: string
  task: WorkshopTask
  readOnly: boolean
}

/**
 * AUT-640: who pays the lines of a task. Only shown for staff when split invoicing is on,
 * so tenants without the flag keep today's screen.
 */
export function TaskCostBearerControl({ workshopOrderId, task, readOnly }: TaskCostBearerControlProps) {
  const { t } = useTranslation(['workshop', 'enums'])
  const { data: settings } = useFinanceSettings()
  const updateTask = useUpdateWorkshopTask()

  const enabled = settings?.split_invoicing_enabled === true
  if (!enabled) return null

  const change = async (costBearer: CostBearer) => {
    try {
      await updateTask.mutateAsync({ orderId: workshopOrderId, taskId: task.id, costBearer })
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('workshop:orderDetail.toast.costBearerUpdateFailed')))
    }
  }

  const bearer = task.cost_bearer ?? 'CUSTOMER'

  return (
    <div className="flex flex-wrap items-start gap-x-2 gap-y-1" data-testid={`task-cost-bearer-${task.id}`}>
      <div className="flex items-center gap-1">
        <span className={TASK_FACT_LABEL}>{t('workshop:taskList.costBearer')}</span>
        <InfoHint label={t('workshop:taskList.costBearer')}>{t('workshop:taskList.costBearerHint')}</InfoHint>
      </div>
      <Select
        value={bearer}
        disabled={readOnly || updateTask.isPending}
        onValueChange={(value) => void change(value as CostBearer)}
      >
        <SelectTrigger className="h-11 w-auto gap-2 pointer-fine:h-8" aria-label={t('workshop:taskList.costBearer')}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {COST_BEARERS.map((bearer) => (
            <SelectItem key={bearer} value={bearer}>
              {t(`enums:costBearer.${bearer}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {hasThirdPartyWork(task) ? (
        <TaskPayerControl workshopOrderId={workshopOrderId} task={task} readOnly={readOnly} />
      ) : null}
    </div>
  )
}
