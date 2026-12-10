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
      columnTitle: t('orders.list.columns.estimate'),
      filterTitle: t('estimateState.filterTitle'),
      options: ESTIMATE_STATES.map((state) => ({ value: state, label: labels[state] })),
    }
  }, [t])
}

/** KVA-Stand of the newest estimate version (AUT-1927); nothing for an order without an estimate. */
export function EstimateStateBadge({ state, orderId }: { state?: EstimateState | null; orderId: string }) {
  const { labels } = useEstimateStateText()
  if (!state) return null
  return (
    <span data-testid={`estimate-state-${orderId}`} data-estimate-state={state} className="inline-flex">
      <StatusBadge status={`KVA_${state}`} label={labels[state]} />
    </span>
  )
}
