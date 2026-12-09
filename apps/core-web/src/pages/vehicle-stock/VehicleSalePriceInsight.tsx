import { useTranslation } from 'react-i18next'
import { formatCurrency, formatPercent } from '@/lib/format'
import type { SalePriceInsight } from './vehicle-sale-price-insight'

/** Listing price, deviation (€ and %) and margin next to the sale price field. */
export function VehicleSalePriceInsight({ insight }: { insight: SalePriceInsight }) {
  const { t } = useTranslation('vehicleStock')
  const isMarkup = insight.deviation > 0
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm" data-testid="sale-price-insight">
      <dt className="text-muted-foreground">{t('sale.priceInsight.listingPrice')}</dt>
      <dd className="text-right tabular-nums">{formatCurrency(insight.listingPrice)}</dd>
      <dt className="text-muted-foreground">
        {t(isMarkup ? 'sale.priceInsight.markup' : 'sale.priceInsight.discount')}
      </dt>
      <dd className="text-right tabular-nums">
        {formatCurrency(Math.abs(insight.deviation))} ({formatPercent(Math.abs(insight.deviationPercent))})
      </dd>
      <dt className="text-muted-foreground">{t('sale.priceInsight.margin')}</dt>
      <dd className={`text-right tabular-nums ${insight.margin < 0 ? 'text-destructive' : ''}`}>
        {formatCurrency(insight.margin)}
      </dd>
    </dl>
  )
}
