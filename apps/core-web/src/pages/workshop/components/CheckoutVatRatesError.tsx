import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import type { CheckoutFixedTotals } from './checkout-vat'

/** The checkout preview has no VAT and gross without the server's rates: say so and offer a reload. */
export function CheckoutVatRatesError({
  fixedTotals,
  liveTax,
  onRetry,
}: {
  fixedTotals: CheckoutFixedTotals | null | undefined
  liveTax: number
  onRetry?: () => void
}) {
  const { t } = useTranslation('workshop')
  // Only when an amount really is unknown: a line with its own rate needs no lookup.
  if (!onRetry || fixedTotals || Number.isFinite(liveTax)) return null
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive" data-testid="checkout-vat-rates-error">
      <span>{t('checkout.totals.vatRatesError')}</span>
      <Button type="button" variant="outline" size="sm" className="max-md:min-h-11" data-action-exempt="ui-state" onClick={onRetry}>
        {t('checkout.totals.vatRatesRetry')}
      </Button>
    </div>
  )
}
