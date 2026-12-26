import { useTranslation } from 'react-i18next'

import type { TradeInFacts } from '@/api/vehicle-sale-trade-in-value'
import { todayInputValue } from '@/lib/date-utils'
import { formatCurrency, formatIsoDateOnly, formatNumber } from '@/lib/format'
import { TradeInLoanSplitLine } from './TradeInLoanSplitLine'

/** What the contract says about the trade-in. */
export function TradeInContractFacts({ tradeIn, today = new Date() }: { tradeIn: TradeInFacts; today?: Date }) {
  const { t } = useTranslation('vehicleStock')
  // `valid_until` is a calendar day; the offer counts until that day is over.
  const expired = tradeIn.valid_until !== null && tradeIn.valid_until < todayInputValue(today)
  const facts = [
    { label: t('tradeInValue.facts.value'), value: formatCurrency(tradeIn.value) },
    {
      label: t('tradeInValue.facts.agreedMileage'),
      value: tradeIn.agreed_mileage === null ? null : `${formatNumber(tradeIn.agreed_mileage)} km`,
    },
    { label: t('tradeInValue.facts.agreedCondition'), value: tradeIn.agreed_condition },
    {
      label: t('tradeInValue.facts.validUntil'),
      value: tradeIn.valid_until === null ? null : formatIsoDateOnly(tradeIn.valid_until),
    },
  ]
  return (
    <div className="space-y-2">
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        {facts.map((fact) => (
          <div key={fact.label}>
            <dt className="text-xs text-muted-foreground">{fact.label}</dt>
            <dd className="break-words">{fact.value ?? t('shared.emDash')}</dd>
          </div>
        ))}
      </dl>
      {expired ? <p className="text-sm text-warning">{t('tradeInValue.facts.expired')}</p> : null}
      <TradeInLoanSplitLine split={tradeIn.loan_split} />
    </div>
  )
}
