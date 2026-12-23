import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'

/** The checkout preview has no VAT and gross without the server's rates: say so and offer a reload. */
export function CheckoutVatRatesError({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation('workshop')
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive" data-testid="checkout-vat-rates-error">
      <span>{t('checkout.totals.vatRatesError')}</span>
      <Button type="button" variant="outline" size="sm" className="max-md:min-h-11" data-action-exempt="ui-state" onClick={onRetry}>
        {t('checkout.totals.vatRatesRetry')}
      </Button>
    </div>
  )
}
