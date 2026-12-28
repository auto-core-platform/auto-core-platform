import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import type { WarrantyPayerOptions, WorkshopTask } from '@/api/types'
import { useWarrantyPayerOptions } from '@/api/warranty-payer-options'
import { useUpdateWorkshopTask } from '@/api/workshop'
import { BillToCustomerPicker } from '@/components/customers/BillToCustomerPicker'
import { PayerSettingsHint } from '@/components/workshop/PayerSettingsHint'
import { getErrorMessage } from '@/lib/error-utils'

type TaskPayerControlProps = {
  workshopOrderId: string
  task: WorkshopTask
  readOnly: boolean
}

/**
 * The payer shown for a task: the one chosen on it, else whom its warranty and goodwill lines are proposed
 * to be billed to (more than one name when they differ). `missing` = some of that work has no payer.
 */
export function shownPayer(options: WarrantyPayerOptions, taskId: string) {
  const chosen = options.task_payers.find((entry) => entry.task_id === taskId)
  if (chosen) {
    const payer = { id: chosen.payer_customer_id, name: chosen.payer_name }
    return { payer, chosen: true, source: null, missing: false }
  }
  const proposals = options.task_proposals.filter((entry) => entry.task_id === taskId)
  const named = new Map(
    proposals.flatMap((entry) =>
      entry.payer_customer_id ? [[entry.payer_customer_id, entry.payer_name ?? entry.payer_customer_id] as const] : [],
    ),
  )
  const payer = named.size > 0 ? { id: [...named.keys()].join(' '), name: [...named.values()].join(', ') } : null
  const sources = new Set(proposals.map((entry) => entry.source))
  return {
    payer,
    chosen: false,
    source: sources.size === 1 ? proposals[0]!.source : null,
    missing: proposals.some((entry) => !entry.payer_customer_id),
  }
}

/** AUT-4587: who pays a warranty or goodwill task; a missing payer is said here, not at billing. */
export function TaskPayerControl({ workshopOrderId, task, readOnly }: TaskPayerControlProps) {
  const { t } = useTranslation('workshop')
  const updateTask = useUpdateWorkshopTask()
  const { data: options, isError } = useWarrantyPayerOptions(workshopOrderId, true)

  if (isError) {
    return <p className="text-xs text-destructive">{t('taskPayer.loadFailed')}</p>
  }
  if (!options) return null

  const { payer, chosen, source, missing } = shownPayer(options, task.id)

  const change = async (payerCustomerId: string | null) => {
    try {
      await updateTask.mutateAsync({ orderId: workshopOrderId, taskId: task.id, payerCustomerId })
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('taskPayer.saveFailed')))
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
      {missing ? (
        <>
          <p className="text-xs text-destructive" role="alert">
            {t('taskPayer.missing')}
          </p>
          <PayerSettingsHint />
        </>
      ) : null}
    </div>
  )
}
