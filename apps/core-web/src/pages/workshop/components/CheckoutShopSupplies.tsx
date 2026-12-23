import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { TableCell, TableRow } from '@/components/ui/table'
import { formatTaxRatePercent } from '@/lib/format'
import { formatCurrency } from '@/lib/utils'
import type { CheckoutShopSupplies } from './checkout-billing'

/** AUT-4048: the surcharge as its own row, before and after the draft. */
export function CheckoutShopSuppliesRow({ shopSupplies }: { shopSupplies: CheckoutShopSupplies | null | undefined }) {
  const { t, i18n } = useTranslation('workshop')
  if (!shopSupplies) return null
  return (
    <TableRow data-testid='checkout-shop-supplies'>
      <TableCell colSpan={4} className='text-sm font-medium max-md:flex-1'>
        {shopSupplies.percent === null
          ? t('checkoutSummary.shopSupplies')
          : t('checkoutSummary.shopSuppliesPercent', { percent: formatTaxRatePercent(shopSupplies.percent, i18n.language) })}
      </TableCell>
      <TableCell className='text-right font-medium max-md:ml-auto'>{formatCurrency(shopSupplies.net)}</TableCell>
    </TableRow>
  )
}

/** The totals may lack the surcharge: say so next to them, also while the checkout is closed. */
export function CheckoutShopSuppliesError({ failed, onRetry }: { failed?: boolean; onRetry?: () => void }) {
  const { t } = useTranslation('workshop')
  if (!failed) return null
  return (
    <div aria-live='polite' className='flex flex-wrap items-center gap-2 text-sm text-destructive' data-testid='checkout-shop-supplies-error'>
      <span>{t('checkoutSummary.shopSuppliesError')}</span>
      <Button type='button' variant='outline' size='sm' className='max-md:min-h-11' onClick={onRetry} data-action-exempt='ui-state'>
        {t('checkoutSummary.shopSuppliesRetry')}
      </Button>
    </div>
  )
}
