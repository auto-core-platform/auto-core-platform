import { useTranslation } from 'react-i18next'
import { formatPercent } from '@/lib/format'
import { parseEuroInput } from '@/lib/euro-input'
import { parseUnitPrice } from '@/lib/unit-price'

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
  const cost = parseUnitPrice(costText)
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

type MarginLine = { key: 'onCost' | 'onAverage' | null; result: PriceMargin }

/** One line for the purchase price, or one each for purchase price and stock average when their figures differ. */
function useMarginLines(costText: string, retailText: string, averageCost: number | null): { lines: MarginLine[]; warning: 'belowCost' | 'belowAverage' | null } {
  const figures = useFigures()
  const onCost = priceMargin(costText, retailText)
  const retail = parseEuroInput(retailText)
  const onAverage = averageCost === null || retail === null ? null : marginOf(averageCost, retail)
  if (onAverage === null || (onCost && figures(onCost) === figures(onAverage))) {
    return { lines: onCost ? [{ key: null, result: onCost }] : [], warning: onCost?.belowCost ? 'belowCost' : null }
  }
  const average: MarginLine = { key: 'onAverage', result: onAverage }
  return {
    lines: onCost ? [{ key: 'onCost', result: onCost }, average] : [average],
    warning: onCost?.belowCost ? 'belowCost' : onAverage.belowCost ? 'belowAverage' : null,
  }
}

/**
 * Live markup and margin under the price fields; warns (never blocks) when retail is below cost.
 * With stock on hand, `averageCost` adds the figures on the average whenever they differ from the purchase price.
 */
export function PriceMarginHint({ costText, retailText, averageCost = null }: { costText: string; retailText: string; averageCost?: number | null }) {
  const { t } = useTranslation('inventory')
  const figures = useFigures()
  const { lines, warning } = useMarginLines(costText, retailText, averageCost)
  if (lines.length === 0) return null
  return (
    <div
      data-testid="price-margin-hint"
      data-below-cost={warning ? true : undefined}
      className={warning ? 'rounded-md border border-warning p-2 text-sm text-warning' : 'text-sm text-muted-foreground'}
    >
      {lines.map(({ key, result }) => (
        <p key={key ?? 'only'}>{key ? t(`priceMargin.${key}`, { figures: figures(result) }) : figures(result)}</p>
      ))}
      {warning ? <p role="status" className="font-medium">{t(`priceMargin.${warning}`)}</p> : null}
    </div>
  )
}
