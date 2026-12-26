import { useTranslation } from 'react-i18next'

import type { TradeInLoanSplit } from '@/api/vehicle-sale-trade-in-value'
import { formatCurrency } from '@/lib/format'

/** How a value splits between the open loan and the customer. */
export function TradeInLoanSplitLine({ split }: { split: TradeInLoanSplit | null }) {
  const { t } = useTranslation('vehicleStock')
  if (!split) return null
  return (
    <p className="text-sm text-muted-foreground" data-testid="trade-in-loan-split">
      {t('tradeInValue.loanSplit', {
        bank: split.bank ?? t('tradeInValue.bank'),
        toBank: formatCurrency(split.to_bank),
        remainder: formatCurrency(split.remainder),
      })}
    </p>
  )
}
