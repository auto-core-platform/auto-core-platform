import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/utils'

/** Available stock of a part at the active site: green when on hand, red with a hint when not. */
export function SalesOrderStockBadge({
  available,
  className,
}: {
  available: number | null | undefined
  className?: string
}) {
  const { t } = useTranslation('sales')
  const quantity = Number(available ?? 0)
  const inStock = quantity > 0
  return (
    <span
      data-stock-state={inStock ? 'in-stock' : 'out-of-stock'}
      className={cn('text-xs font-medium', inStock ? 'text-success' : 'text-destructive', className)}
    >
      {inStock ? t('orders.create.stock.available', { count: quantity }) : t('orders.create.stock.none')}
    </span>
  )
}
