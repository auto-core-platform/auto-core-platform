import { useTranslation } from 'react-i18next'

import { StatusBadge } from '@/components/status/StatusBadge'
import type { EstimateListRow } from '@/features/actions/estimate-row-actions'
import { formatEstimateMoney } from '@/features/workshop/workshop-estimate-decision'
import { formatPercent } from '@/lib/format'
import { cn } from '@/lib/utils'

const EMPTY_CELL = '—'

/** The signed deviation of an order from its approved estimate, "+37,7 %". */
export function formatEstimateDeviation(pct: string): string {
  const value = Number(pct)
  return `${value > 0 ? '+' : ''}${formatPercent(value)}`
}

/**
 * Current order total and its deviation from the approved total; only approved estimates carry both. A sent estimate
 * whose order changed afterwards is only marked (AUT-3878).
 */
export function EstimateDeviationCell({ row }: { row: Pick<EstimateListRow, 'current_total_gross' | 'deviation_pct' | 'deviates' | 'changed_since_send'> }) {
  const { t } = useTranslation('workshop')
  if (row.changed_since_send) {
    return <StatusBadge status="OVERDUE" label={t('estimateList.changedSinceSend')} />
  }
  if (row.current_total_gross == null) {
    return <span>{EMPTY_CELL}</span>
  }
  return (
    <span className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1" data-testid="estimate-deviation-cell">
      <span className={cn(row.deviates && 'font-medium text-destructive')}>
        {formatEstimateMoney(row.current_total_gross)}
        {row.deviation_pct == null ? null : <span className="ml-1 whitespace-nowrap text-muted-foreground">{formatEstimateDeviation(row.deviation_pct)}</span>}
      </span>
      {row.deviates ? <StatusBadge status="OVERDUE" label={t('estimateList.filters.deviating')} /> : null}
    </span>
  )
}
