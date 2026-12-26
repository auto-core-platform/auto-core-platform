import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import type { CostBearer, WarrantyPayerOptions, WorkshopTask } from '@/api/types'
import { warrantyPayerOptionsKey, useWarrantyPayerOptions } from '@/api/warranty-payer-options'
import { useUpdateWorkshopTask } from '@/api/workshop'
import { BillToCustomerPicker } from '@/components/customers/BillToCustomerPicker'
import { getErrorMessage } from '@/lib/error-utils'

type TaskPayerControlProps = {
  workshopOrderId: string
  task: WorkshopTask
  bearer: CostBearer
  readOnly: boolean
}

/** The payer shown for a task: the one chosen on it, else the proposal, else nobody. */
export function shownPayer(options: WarrantyPayerOptions, taskId: string, bearer: CostBearer) {
  const chosen = options.task_payers.find((entry) => entry.task_id === taskId)
  if (chosen) {
    return { payer: { id: chosen.payer_customer_id, name: chosen.payer_name }, chosen: true, source: null }
  }
  const proposal = options.proposals.find((entry) => entry.cost_bearer === bearer)
  const payer = proposal?.payer_customer_id
    ? { id: proposal.payer_customer_id, name: proposal.payer_name ?? proposal.payer_customer_id }
    : null
  return { payer, chosen: false, source: proposal?.source ?? null }
}

/** AUT-4587: who pays a warranty or goodwill task; a missing payer is said here, not at billing. */
export function TaskPayerControl({ workshopOrderId, task, bearer, readOnly }: TaskPayerControlProps) {
  const { t } = useTranslation('workshop')
  const queryClient = useQueryClient()
  const updateTask = useUpdateWorkshopTask()
  const { data: options, isError } = useWarrantyPayerOptions(workshopOrderId, true)

  if (isError) {
    return <p className="text-xs text-destructive">{t('taskPayer.loadFailed')}</p>
  }
  if (!options) return null

  const { payer, chosen, source } = shownPayer(options, task.id, bearer)

  const change = async (payerCustomerId: string | null) => {
    try {
      await updateTask.mutateAsync({ orderId: workshopOrderId, taskId: task.id, payerCustomerId })
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('taskPayer.saveFailed')))
    } finally {
      await queryClient.invalidateQueries({ queryKey: warrantyPayerOptionsKey(workshopOrderId) })
    }
  }

  return (
    <div className="max-w-xs space-y-1" data-testid={`task-payer-${task.id}`}>
      <span className="text-sm font-semibold">{t('taskPayer.label')}</span>
      <BillToCustomerPicker
        value={payer}
        suggestions={options.possible_payers}
        clearable={chosen}
        disabled={readOnly || updateTask.isPending}
        onChange={(next) => void change(next?.id ?? null)}
        labels={{
          none: t('taskPayer.none'),
          search: t('taskPayer.search'),
          loading: t('taskPayer.searching'),
          empty: t('taskPayer.empty'),
          clear: t('taskPayer.reset'),
          ariaLabel: t('taskPayer.label'),
        }}
      />
      {source ? <p className="text-xs text-muted-foreground">{t(`taskPayer.source.${source}`)}</p> : null}
      {!payer ? (
        <p className="text-xs text-destructive" role="alert">
          {t('taskPayer.missing')}
        </p>
      ) : null}
    </div>
  )
}
