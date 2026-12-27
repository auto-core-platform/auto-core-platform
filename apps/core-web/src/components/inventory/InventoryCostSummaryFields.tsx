import { useTranslation } from 'react-i18next'
import type { InventoryCostSummary } from '@/api/inventory'
import type { InventoryItem } from '@/api/types'
import { formatCurrency, formatDate, formatPercent } from '@/lib/format'
import { marginOf } from './PriceMarginHint'
import { stockAverageOf } from './stock-average'
import { formatUnitPrice } from '@/lib/unit-price'

type Item = Pick<InventoryItem, 'price' | 'cost_price'> & { cost_summary?: InventoryCostSummary }

function Figure({ label, value, warning }: { label: string; value: string; warning?: string | null }) {
  return (
    <div className="min-w-0 space-y-1">
      <dt className="text-xs font-medium text-muted-foreground uppercase">{label}</dt>
      <dd className="break-words font-semibold">{value}</dd>
      {warning ? <dd role="status" className="text-xs font-medium text-warning">{warning}</dd> : null}
    </div>
  )
}

/** Margin on the average while stock is on hand, else on the item's purchase price. */
function MarginFigure({ average, item }: { average: number | null; item: Item }) {
  const { t } = useTranslation('inventory')
  const onStock = average !== null
  const margin = marginOf(average ?? item.cost_price ?? 0, item.price)
  return (
    <Figure
      label={t(onStock ? 'costSummary.marginAverage' : 'costSummary.marginCost')}
      value={margin?.margin == null ? '–' : formatPercent(margin.margin)}
      warning={margin?.belowCost ? t(onStock ? 'priceMargin.belowAverage' : 'priceMargin.belowCost') : null}
    />
  )
}

const money = (amount: string | null) => (amount === null ? '–' : formatCurrency(Number(amount)))

function CostSummaryList({ summary, item }: { summary: InventoryCostSummary; item: Item }) {
  const { t } = useTranslation('inventory')
  const last = summary.last_purchase
  return (
    <dl data-testid="cost-summary" className="grid grid-cols-2 gap-4 border-t pt-4 sm:grid-cols-4">
      <Figure label={t('costSummary.average')} value={money(summary.average_unit_cost)} />
      <Figure
        label={t('costSummary.lastPurchase')}
        value={last ? `${formatUnitPrice(last.unit_cost)} · ${formatDate(last.booked_at)}` : '–'}
      />
      <Figure label={t('costSummary.stockValue')} value={money(summary.stock_value)} />
      <MarginFigure average={stockAverageOf(summary)} item={item} />
    </dl>
  )
}

/** Average cost, last purchase, stock value and margin; the API sends them only to holders of the purchase cost right. */
export function InventoryCostSummaryFields({ item }: { item: Item }) {
  return item.cost_summary ? <CostSummaryList summary={item.cost_summary} item={item} /> : null
}
