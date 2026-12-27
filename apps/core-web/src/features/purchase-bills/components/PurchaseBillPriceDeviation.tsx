import { useTranslation } from 'react-i18next'
import { formatUnitPrice } from '@/lib/unit-price'
import { cn } from '@/lib/utils'
import {
  formatSignedCurrency,
  formatSignedPercent,
  getPriceDeviation,
} from '../price-deviation'
import type { BillLine } from '../types'

/** Order price and colored deviation under the unit-cost input of receipt lines. */
export function PurchaseBillPriceDeviation({ line }: { line: BillLine }) {
  const { t } = useTranslation('finance')
  if (line.orderUnitCost == null) return null
  const deviation = getPriceDeviation(line)

  return (
    <div className="mt-1 space-y-0.5 text-xs" data-testid="price-deviation">
      <div className="text-muted-foreground">
        {t('purchaseBills.form.orderUnitCost', { amount: formatUnitPrice(line.orderUnitCost) })}
      </div>
      {deviation && (
        <div
          className={cn('font-medium', deviation.delta > 0 ? 'text-destructive' : 'text-success')}
        >
          {deviation.percent == null
            ? t('purchaseBills.form.priceDeviationNoPercent', {
                delta: formatSignedCurrency(deviation.delta),
              })
            : t('purchaseBills.form.priceDeviation', {
                delta: formatSignedCurrency(deviation.delta),
                percent: formatSignedPercent(deviation.percent),
              })}
        </div>
      )}
    </div>
  )
}
