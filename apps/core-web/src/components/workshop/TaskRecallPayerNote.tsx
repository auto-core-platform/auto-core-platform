import { useTranslation } from 'react-i18next'

import { useFinanceSettings } from '@/api/useFinance'
import { useOrderCostBearers } from '@/api/order-cost-bearers'
import type { WorkshopTask } from '@/api/types'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'

type Props = { workshopOrderId: string; task: WorkshopTask }

/**
 * AUT-4590: on a task from a recall or service campaign. Without split invoicing it says who
 * normally pays; with it, that the chosen cost bearer has no payer yet.
 */
export function TaskRecallPayerNote({ workshopOrderId, task }: Props) {
  if (!task.from_recall) return null
  return <RecallPayerNote workshopOrderId={workshopOrderId} task={task} />
}

function RecallPayerNote({ workshopOrderId, task }: Props) {
  const { t } = useTranslation(['workshop', 'enums'])
  const { data: settings } = useFinanceSettings()
  const bearer = task.cost_bearer ?? 'CUSTOMER'
  const split = settings?.split_invoicing_enabled === true
  const mayRead = can(useAccess(), 'invoice.read')
  const { data: summary } = useOrderCostBearers(
    workshopOrderId,
    `recall:${task.id}:${bearer}`,
    mayRead && split && bearer !== 'CUSTOMER',
  )

  const missing = summary?.recall_tasks_without_payer?.includes(task.id) === true
  const text =
    settings && !split
      ? t('workshop:recallBilling.taskMark')
      : missing
        ? t('workshop:recallBilling.payerMissing', { bearer: t(`enums:costBearer.${bearer}`) })
        : null
  if (!text) return null
  return (
    <p className="text-sm font-medium text-destructive" data-testid={`task-recall-note-${task.id}`}>
      {text}
    </p>
  )
}
