import { useTranslation } from 'react-i18next'
import { DateField } from '@/components/ui/date-field'

type NovaStandardDatesProps = {
  visible: boolean
  deliveryDate: string
  contractDate: string
  onDeliveryDateChange: (iso: string) => void
  onContractDateChange: (iso: string) => void
}

/** Optional dates of the standard preview. */
export function NovaStandardDates({
  visible,
  deliveryDate,
  contractDate,
  onDeliveryDateChange,
  onContractDateChange,
}: NovaStandardDatesProps) {
  const { t } = useTranslation('vehicles')
  if (!visible) return null
  return (
    <>
      <label className="min-w-48 space-y-1 text-sm">
        <span className="text-muted-foreground">{t('novaPreview.deliveryDate')}</span>
        <DateField aria-label={t('novaPreview.deliveryDateAria')} value={deliveryDate} onChange={onDeliveryDateChange} />
      </label>
      <label className="min-w-48 space-y-1 text-sm">
        <span className="text-muted-foreground">{t('novaPreview.contractDate')}</span>
        <DateField aria-label={t('novaPreview.contractDateAria')} value={contractDate} onChange={onContractDateChange} />
      </label>
    </>
  )
}
