import { useTranslation } from 'react-i18next'
import type { PriceWarning } from './sales-order-price-warning'

/** Under an order line: the price is worth a second look (AUT-3378). */
export function PriceWarningNote({ warning }: { warning?: PriceWarning }) {
  const { t } = useTranslation('sales')
  if (!warning) return null
  return (
    <p className="mt-1 text-xs text-destructive" data-testid="sales-order-price-warning">
      {t(`orders.priceWarning.${warning}`)}
    </p>
  )
}
