import { useTranslation } from 'react-i18next'
import { parseLocalDate } from '@/lib/date-utils'
import { formatCurrency, formatDate, formatPercent } from '@/lib/format'
import type { SkontoOffer } from '../payment-terms'

/** "Skonto bis 23.12.2026: 2,5 % = 25,00 €" (deadline, percent and amount of the vendor's Skonto). */
export function SkontoText({ skonto }: { skonto: SkontoOffer }) {
  const { t } = useTranslation('finance')
  const deadline = parseLocalDate(skonto.deadline)
  return (
    <>
      {t(skonto.amount > 0 ? 'purchaseBills.skonto.summary' : 'purchaseBills.skonto.summaryNoAmount', {
        date: deadline ? formatDate(deadline) : skonto.deadline,
        percent: formatPercent(skonto.percent, { maximumFractionDigits: 2 }),
        amount: formatCurrency(skonto.amount),
      })}
    </>
  )
}
