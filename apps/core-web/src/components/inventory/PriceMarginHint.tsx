import { useTranslation } from 'react-i18next'
import { formatPercent } from '@/lib/format'
import { parseEuroInput } from '@/lib/euro-input'

export type PriceMargin = { markup: number; margin: number | null; belowCost: boolean }

/** Markup on cost and margin on retail in percent; null when cost is zero or less or retail is negative. */
export function marginOf(cost: number, retail: number): PriceMargin | null {
  if (cost <= 0 || retail < 0) return null
  return {
    markup: ((retail - cost) / cost) * 100,
    margin: retail > 0 ? ((retail - cost) / retail) * 100 : null,
    belowCost: retail < cost,
  }
}

/** `marginOf` for typed amounts; null while cost or retail is empty or unreadable. */
export function priceMargin(costText: string, retailText: string): PriceMargin | null {
  const cost = parseEuroInput(costText)
  const retail = parseEuroInput(retailText)
  return cost === null || retail === null ? null : marginOf(cost, retail)
}

function useFigures() {
  const { t } = useTranslation('inventory')
  return (result: PriceMargin) =>
    t('priceMargin.figures', {
      markup: formatPercent(result.markup),
      margin: result.margin === null ? '–' : formatPercent(result.margin),
    })
}

/**
 * Live markup and margin under the price fields; warns (never blocks) when retail is below cost.
 * With stock on hand, `averageCost` adds the figures on the average whenever they differ from the purchase price.
 */
export function PriceMarginHint({ costText, retailText, averageCost = null }: { costText: string; retailText: string; averageCost?: number | null }) {
  const { t } = useTranslation('inventory')
  const figures = useFigures()
  const onCost = priceMargin(costText, retailText)
  const retail = parseEuroInput(retailText)
  const onAverage = averageCost === null || retail === null ? null : marginOf(averageCost, retail)
  const differs = onAverage !== null && (onCost === null || figures(onCost) !== figures(onAverage))
  if (!onCost && !differs) return null
  const belowCost = Boolean(onCost?.belowCost)
  const belowAverage = differs && onAverage.belowCost
  return (
    <div
      data-testid="price-margin-hint"
      data-below-cost={belowCost || belowAverage || undefined}
      className={
        belowCost || belowAverage
          ? 'rounded-md border border-warning p-2 text-sm text-warning'
          : 'text-sm text-muted-foreground'
      }
    >
      {onCost ? <p>{differs ? t('priceMargin.onCost', { figures: figures(onCost) }) : figures(onCost)}</p> : null}
      {differs ? <p>{t('priceMargin.onAverage', { figures: figures(onAverage) })}</p> : null}
      {belowCost ? <p role="status" className="font-medium">{t('priceMargin.belowCost')}</p> : null}
      {belowAverage && !belowCost ? <p role="status" className="font-medium">{t('priceMargin.belowAverage')}</p> : null}
    </div>
  )
}
