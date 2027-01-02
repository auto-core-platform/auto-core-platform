import { useTranslation } from 'react-i18next'

import type { WarrantyPayerOptions, WorkshopTask } from '@/api/types'
import { useWarrantyPayerOptions } from '@/api/warranty-payer-options'
import { BillToCustomerPicker } from '@/components/customers/BillToCustomerPicker'
import { PayerSettingsHint } from '@/components/workshop/PayerSettingsHint'
import { usePayerChange } from '@/components/workshop/usePayerChange'
import { TASK_FACT_LABEL } from './task-detail-look'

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

/** AUT-4749: old and new payer of a payer-only change; no id = back to the proposal. */
export function payerChangeNames(
  options: WarrantyPayerOptions,
  taskId: string,
  next: { id: string | null; name?: string },
  labels: { none: string; proposal: string },
) {
  const proposed = options.task_proposals
    .filter((entry) => entry.task_id === taskId)
    .flatMap((entry) => entry.payer_name ?? [])
  const to = next.id
    ? (next.name ?? options.possible_payers.find((payer) => payer.id === next.id)?.name ?? next.id)
    : [...new Set(proposed)].join(', ') || labels.proposal
  return { from: shownPayer(options, taskId).payer?.name ?? labels.none, to }
}

/** AUT-4587: who pays a warranty or goodwill task; a missing payer is said here, not at billing. */
export function TaskPayerControl({ workshopOrderId, task, readOnly }: TaskPayerControlProps) {
  const { t } = useTranslation('workshop')
  const payerChange = usePayerChange(workshopOrderId)
  const { data: options, isError } = useWarrantyPayerOptions(workshopOrderId, true)

  if (isError) {
    return <p className="text-xs text-destructive">{t('taskPayer.loadFailed')}</p>
  }
  if (!options) return null

  const { payer, chosen, source, missing } = shownPayer(options, task.id)

  const change = (payerCustomerId: string | null, name?: string) =>
    payerChange.change({
      task,
      target: { payerCustomerId },
      payerNames: payerChangeNames(options, task.id, { id: payerCustomerId, name }, {
        none: t('taskPayer.none'),
        proposal: t('taskPayer.reset'),
      }),
      failure: t('taskPayer.saveFailed'),
    })

  return (
    <div className="flex flex-wrap items-start gap-x-2 gap-y-1" data-testid={`task-payer-${task.id}`}>
      <span className={TASK_FACT_LABEL}>{t('taskPayer.label')}</span>
      <div className="min-w-40 max-w-xs md:pointer-fine:[&_button]:h-8 md:pointer-fine:[&_button]:min-h-8">
        <BillToCustomerPicker
          value={payer}
          suggestions={options.possible_payers}
          clearable={chosen}
          disabled={readOnly || payerChange.pending}
          onChange={(next) => void change(next?.id ?? null, next?.name)}
          labels={{
            none: t('taskPayer.none'),
            search: t('taskPayer.search'),
            loading: t('taskPayer.searching'),
            empty: t('taskPayer.empty'),
            clear: t('taskPayer.reset'),
            ariaLabel: t('taskPayer.label'),
          }}
        />
      </div>
      {source ? <p className="self-center text-xs text-muted-foreground">{t(`taskPayer.source.${source}`)}</p> : null}
      {missing ? (
        <>
          <p className="basis-full text-xs text-destructive" role="alert">
            {t('taskPayer.missing')}
          </p>
          <PayerSettingsHint />
        </>
      ) : null}
      {payerChange.dialog}
    </div>
  )
}
