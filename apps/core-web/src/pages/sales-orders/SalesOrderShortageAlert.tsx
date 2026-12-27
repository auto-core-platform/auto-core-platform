import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { SalesOrder } from '@/api/types'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { formatQuantityLocalized } from '@/lib/format/display'
import { salesHoldText } from './sales-order-hold-text'
import { missingQuantity, useOpenSalesOrderStock } from './sales-order-stock'

/** Names every part the order cannot cover, next to "confirm" and "create invoice". Gone once the order is invoiced or cancelled. */
export function SalesOrderShortageAlert({
  order,
  action,
}: {
  order: SalesOrder
  /** Shown while at least one part of the order is in stock. */
  action?: ReactNode
}) {
  const { t, i18n } = useTranslation('sales')
  const stocks = useOpenSalesOrderStock(order)
  const short = [...stocks].filter(([, stock]) => missingQuantity(stock) > 0)
  if (short.length === 0) return null
  const anyInStock = [...stocks.values()].some((stock) => stock.available > 0)

  const partName = (catalogItemId: string) => {
    const line = order.items.find((item) => item.catalog_item_id === catalogItemId)
    return [line?.catalog_item?.sku, line?.description].filter(Boolean).join(' · ')
  }

  return (
    <Alert variant="destructive" data-testid="sales-order-shortage">
      <AlertTitle as="h2">{t('orders.detail.shortage.title')}</AlertTitle>
      <AlertDescription>
        <ul>
          {short.map(([catalogItemId, stock]) => (
            <li key={catalogItemId} className="break-words">
              {[
                t('orders.detail.shortage.line', {
                  part: partName(catalogItemId),
                  required: formatQuantityLocalized(stock.required, i18n.language),
                  available: formatQuantityLocalized(stock.available, i18n.language),
                }),
                salesHoldText(stock.heldBy, t, i18n.language),
              ]
                .filter(Boolean)
                .join(', ')}
            </li>
          ))}
        </ul>
        {anyInStock && action}
      </AlertDescription>
    </Alert>
  )
}
