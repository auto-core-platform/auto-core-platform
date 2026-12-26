import { useTranslation } from 'react-i18next'

import type { TradeInRevaluation } from '@/api/vehicle-sale-trade-in-value'
import { formatCurrency, formatDate } from '@/lib/format'
import { TradeInFileButtons } from './TradeInFileButtons'

/** One agreed change in the history: when, from what to what, and why. */
export function TradeInRevaluationEntry({ saleId, revaluation }: { saleId: string; revaluation: TradeInRevaluation }) {
  const { t } = useTranslation('vehicleStock')
  const values = { from: formatCurrency(revaluation.old_value), to: formatCurrency(revaluation.new_value) }
  return (
    <li className="space-y-1 text-sm">
      <p className="font-medium">
        {formatDate(revaluation.applied_at)}
        {' · '}
        {revaluation.kind === 'TAKEN_OUT'
          ? t('tradeInValue.history.takenOut', values)
          : t('tradeInValue.history.newValue', values)}
      </p>
      <p className="break-words text-muted-foreground">{revaluation.reason}</p>
      <TradeInFileButtons saleId={saleId} revaluation={revaluation} />
    </li>
  )
}
