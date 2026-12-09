import { useTranslation } from 'react-i18next'
import { parseLocalDate } from '@/lib/date-utils'
import { formatCurrency, formatDate } from '@/lib/format'
import type { SkontoOffer } from '../payment-terms'

/** "Skonto bis 23.12.2026: 2 % = 20,00 €" (deadline, percent and amount of the vendor's Skonto). */
export function SkontoText({ skonto }: { skonto: SkontoOffer }) {
  const { t } = useTranslation('finance')
  const deadline = parseLocalDate(skonto.deadline)
  return (
    <>
      {t('purchaseBills.skonto.summary', {
        date: deadline ? formatDate(deadline) : skonto.deadline,
        percent: skonto.percent,
        amount: formatCurrency(skonto.amount),
      })}
    </>
  )
}
