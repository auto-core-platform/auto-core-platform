import { useTranslation } from 'react-i18next'
import { formatPercent } from '@/lib/format'
import { parseDecimalInput } from '@/lib/decimal-input'

export type PriceMargin = { markup: number; margin: number | null; belowCost: boolean }

/** Markup on cost and margin on retail in percent; null while cost is missing or zero or retail is empty. */
export function priceMargin(costText: string, retailText: string): PriceMargin | null {
  const cost = parseDecimalInput(costText)
  const retail = parseDecimalInput(retailText)
  if (cost === null || retail === null || cost <= 0 || retail < 0) return null
  return {
    markup: ((retail - cost) / cost) * 100,
    margin: retail > 0 ? ((retail - cost) / retail) * 100 : null,
    belowCost: retail < cost,
  }
}

/** Live markup and margin under the price fields; warns (never blocks) when retail is below cost. */
export function PriceMarginHint({ costText, retailText }: { costText: string; retailText: string }) {
  const { t } = useTranslation('inventory')
  const result = priceMargin(costText, retailText)
  if (!result) return null
  const figures = t('priceMargin.figures', {
    markup: formatPercent(result.markup),
    margin: result.margin === null ? '–' : formatPercent(result.margin),
  })
  return (
    <div
      role="status"
      data-testid="price-margin-hint"
      data-below-cost={result.belowCost || undefined}
      className={
        result.belowCost
          ? 'rounded-md border border-warning/30 bg-warning/10 p-2 text-sm text-warning'
          : 'text-sm text-muted-foreground'
      }
    >
      <p>{figures}</p>
      {result.belowCost ? <p className="font-medium">{t('priceMargin.belowCost')}</p> : null}
    </div>
  )
}
