import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { StatusBadge } from '@/components/status/StatusBadge'
import type { BoardOrder } from '@/api/workshop'

export type EstimateState = NonNullable<BoardOrder['estimateState']>

export const ESTIMATE_STATES: EstimateState[] = ['PENDING', 'APPROVED', 'DECLINED', 'EXPIRED', 'DEVIATES', 'DRAFT']

/** Labels and filter options of the KVA state, literal keys so the i18n check sees them. */
export function useEstimateStateText() {
  const { t } = useTranslation('workshop')
  return useMemo(() => {
    const shortLabels: Record<EstimateState, string> = {
      DRAFT: t('estimateState.short.DRAFT'),
      PENDING: t('estimateState.short.PENDING'),
      APPROVED: t('estimateState.short.APPROVED'),
      DECLINED: t('estimateState.short.DECLINED'),
      EXPIRED: t('estimateState.short.EXPIRED'),
      DEVIATES: t('estimateState.short.DEVIATES'),
    }
    const labels: Record<EstimateState, string> = {
      DRAFT: t('estimateState.DRAFT'),
      PENDING: t('estimateState.PENDING'),
      APPROVED: t('estimateState.APPROVED'),
      DECLINED: t('estimateState.DECLINED'),
      EXPIRED: t('estimateState.EXPIRED'),
      DEVIATES: t('estimateState.DEVIATES'),
    }
    return {
      labels,
      shortLabels,
      columnTitle: t('orders.list.columns.estimate'),
      filterTitle: t('estimateState.filterTitle'),
      options: ESTIMATE_STATES.map((state) => ({ value: state, label: shortLabels[state] })),
    }
  }, [t])
}

/** Estimate status of the newest estimate version (AUT-1927); nothing for an order without an estimate. */
/** `short` drops the "KVA" prefix where the column header already says it. */
export function EstimateStateBadge({ state, orderId, short = false }: { state?: EstimateState | null; orderId: string; short?: boolean }) {
  const { labels, shortLabels } = useEstimateStateText()
  if (!state) return null
  return (
    <span data-testid={`estimate-state-${orderId}`} data-estimate-state={state} className="inline-flex">
      <StatusBadge status={`KVA_${state}`} label={short ? shortLabels[state] : labels[state]} />
    </span>
  )
}
