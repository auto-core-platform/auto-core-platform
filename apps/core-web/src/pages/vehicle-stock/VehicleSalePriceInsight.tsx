import { useTranslation } from 'react-i18next'
import type { VehicleSaleForm } from './useVehicleSaleForm'
import { formatCurrency, formatPercent } from '@/lib/format'
import { computeSalePriceInsight, type SalePriceInsight } from './vehicle-sale-price-insight'

/** Listing price, deviation (€ and %) and margin next to the sale price field. */
function PriceInsightList({ insight }: { insight: SalePriceInsight }) {
  const { t } = useTranslation('vehicleStock')
  const isMarkup = insight.deviation > 0
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm" data-testid="sale-price-insight">
      <dt className="text-muted-foreground">{t('sale.priceInsight.listingPrice')}</dt>
      <dd className="text-right tabular-nums">{formatCurrency(insight.listingPrice)}</dd>
      {insight.deviation !== 0 && (
        <>
          <dt className="text-muted-foreground">
            {t(isMarkup ? 'sale.priceInsight.markup' : 'sale.priceInsight.discount')}
          </dt>
          <dd className="text-right tabular-nums">
            {formatCurrency(Math.abs(insight.deviation))} ({formatPercent(Math.abs(insight.deviationPercent))})
          </dd>
        </>
      )}
      {insight.margin !== null && (
        <>
          <dt className="text-muted-foreground">{t('sale.priceInsight.margin')}</dt>
          <dd className={`text-right tabular-nums ${insight.margin < 0 ? 'text-destructive' : ''}`}>
            {formatCurrency(insight.margin)}
          </dd>
        </>
      )}
    </dl>
  )
}

/** "From listing" hint and the live deviation/margin under the sale price field. */
export function VehicleSalePriceNotes({
  form,
  listingPrice,
  vehicle,
  hideMargin,
}: {
  /** Standard-taxed sales compare net amounts in the tax preview, so the gross margin is left out here. */
  hideMargin: boolean
  form: VehicleSaleForm
  listingPrice: number | null
  vehicle: { cost_basis?: number | string } | undefined
}) {
  const { t } = useTranslation('vehicleStock')
  const insight = computeSalePriceInsight(form.priceNumber, listingPrice, hideMargin ? undefined : vehicle?.cost_basis)
  return (
    <>
      {form.priceFromListing && (
        <p className="text-xs text-muted-foreground">{t('sale.priceInsight.fromListing')}</p>
      )}
      {insight && <PriceInsightList insight={insight} />}
    </>
  )
}
