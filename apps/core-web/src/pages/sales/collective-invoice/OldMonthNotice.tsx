import { useTranslation } from 'react-i18next'
import { InfoHint } from '@/components/ui/info-hint'

/** The VAT of an older month may have to be reported for the month of the delivery. */
export function OldMonthNotice() {
  const { t } = useTranslation('sales')
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2">
      {t('invoices.collective.oldMonth.text')}
      <InfoHint label={t('invoices.collective.oldMonth.hintLabel')}>{t('invoices.collective.oldMonth.effect')}</InfoHint>
    </span>
  )
}
