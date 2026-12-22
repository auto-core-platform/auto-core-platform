import { useTranslation } from 'react-i18next'
import { formatQuantityLocalized } from '@/lib/format/display'
import { cn } from '@/lib/utils'
import { missingQuantity } from './sales-order-stock'

/**
 * Available stock of a part: green when it covers the order, red with the missing quantity when the lines need more
 * (`required`), or red "out of stock" without a requirement (part search).
 */
export function SalesOrderStockBadge({
  available,
  required,
  className,
}: {
  available: number | null | undefined
  /** Quantity of all lines of the part together. */
  required?: number
  className?: string
}) {
  const { t, i18n } = useTranslation('sales')
  const quantity = Number(available ?? 0)
  const missing = required === undefined ? 0 : missingQuantity({ available: quantity, required })
  const state = missing > 0 ? 'short' : quantity > 0 ? 'in-stock' : 'out-of-stock'
  const text = () => {
    if (state === 'in-stock') return t('orders.create.stock.available', { count: quantity })
    if (state === 'out-of-stock') return t('orders.create.stock.none')
    return t('orders.create.stock.short', {
      count: missing,
      available: formatQuantityLocalized(quantity, i18n.language),
      missing: formatQuantityLocalized(missing, i18n.language),
    })
  }
  return (
    <span
      data-stock-state={state}
      className={cn('text-xs font-medium', state === 'in-stock' ? 'text-success' : 'text-destructive', className)}
    >
      {text()}
    </span>
  )
}
