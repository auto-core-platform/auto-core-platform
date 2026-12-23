import { useTranslation } from 'react-i18next'

/** Stands instead of suggestions and search: only Euro bookings can be allocated (AUT-2920). */
export function ForeignCurrencyNotice() {
  const { t } = useTranslation('finance')
  return (
    <div
      role="status"
      data-testid="bank-foreign-currency"
      className="space-y-1 rounded-md border border-border bg-muted/40 p-3 text-sm text-foreground"
    >
      <h2 className="font-semibold">{t('bankReconciliation.foreignCurrency.title')}</h2>
      <p>{t('bankReconciliation.foreignCurrency.nextStep')}</p>
    </div>
  )
}
