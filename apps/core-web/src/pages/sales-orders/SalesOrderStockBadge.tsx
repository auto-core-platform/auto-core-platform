import { useTranslation } from 'react-i18next'
import { formatQuantityLocalized } from '@/lib/format/display'
import { cn } from '@/lib/utils'
import { salesHoldText } from './sales-order-hold-text'
import { missingQuantity, type SalesHold } from './sales-order-stock'

/**
 * Available stock of a part: green (`quiet`: grey) when it covers the order, red with the missing quantity when the lines need more
 * (`required`), or red "out of stock" without a requirement (part search).
 */
export function SalesOrderStockBadge({
  available,
  required,
  heldBy,
  quiet = false,
  className,
}: {
  available: number | null | undefined
  /** Quantity of all lines of the part together. */
  required?: number
  /** Other orders holding the part, named after the figure. */
  heldBy?: SalesHold[]
  /** Order lines: grey while there is enough, so that colour only means something is missing. */
  quiet?: boolean
  className?: string
}) {
  const { t, i18n } = useTranslation('sales')
  const quantity = Number(available ?? 0)
  const missing = required === undefined ? 0 : missingQuantity({ available: quantity, required })
  const state = missing > 0 ? 'short' : quantity > 0 ? 'in-stock' : 'out-of-stock'
  const held = salesHoldText(heldBy, t, i18n.language)
  const text = () => {
    // Held stock is not "no stock": the figure stays a number so the reason can follow it.
    if (state === 'in-stock' || (state === 'out-of-stock' && held)) {
      return t('orders.create.stock.available', { available: formatQuantityLocalized(quantity, i18n.language) })
    }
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
      className={cn('text-xs', state === 'in-stock' && quiet ? 'text-muted-foreground' : 'font-medium', state !== 'in-stock' ? 'text-destructive' : !quiet && 'text-success', className)}
    >
      {[text(), held].filter(Boolean).join(', ')}
    </span>
  )
}
