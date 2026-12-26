import { useTranslation } from 'react-i18next'

import type { TradeInRevaluation } from '@/api/vehicle-sale-trade-in-value'
import { formatCurrency } from '@/lib/format'
import { TradeInFileButtons } from './TradeInFileButtons'
import { TradeInLoanSplitLine } from './TradeInLoanSplitLine'
import { TradeInSignature, type TradeInApplyHooks } from './TradeInSignature'

/** A new value that is only a proposal until the customer signed it. */
export function TradeInPendingProposal({
  saleId,
  revaluation,
  signable,
  ...apply
}: { saleId: string; revaluation: TradeInRevaluation; signable: boolean } & TradeInApplyHooks) {
  const { t } = useTranslation('vehicleStock')
  return (
    <section
      className="space-y-2 rounded-md border border-warning/50 p-3"
      aria-label={t('tradeInValue.pending.title')}
      data-testid="trade-in-pending-proposal"
    >
      <h3 className="text-sm font-medium">{t('tradeInValue.pending.title')}</h3>
      <p className="text-sm">
        {t('tradeInValue.pending.values', {
          from: formatCurrency(revaluation.old_value),
          to: formatCurrency(revaluation.new_value),
          difference: formatCurrency(revaluation.difference),
        })}
      </p>
      <p className="break-words text-sm text-muted-foreground">{revaluation.reason}</p>
      <TradeInLoanSplitLine split={revaluation.loan_split} />
      <TradeInFileButtons saleId={saleId} revaluation={revaluation} />
      {signable ? <TradeInSignature saleId={saleId} revaluationId={revaluation.id} {...apply} /> : null}
    </section>
  )
}
