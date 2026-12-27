import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { InventoryCountPostingPreview } from '@/api/inventory-counts'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatNumber } from '@/lib/format'
import { formatSignedCurrency } from './InventoryCountDifferenceSummary'

type BlockingOrder = InventoryCountPostingPreview['blocked'][number]['orders'][number]

/** Page and label per kind of order or transfer holding the stock. */
const ORDER_KINDS = {
  WORKSHOP: { path: APP_ROUTE_PATHS.workshopOrderDetail, label: 'inventoryCounts.post.orderWorkshop' },
  SALES: { path: APP_ROUTE_PATHS.salesOrderDetail, label: 'inventoryCounts.post.orderSales' },
  TRANSFER: { path: APP_ROUTE_PATHS.stockTransferDetail, label: 'inventoryCounts.post.orderTransfer' },
} as const

function OrderLink({ order }: { order: BlockingOrder }) {
  const { t } = useTranslation('inventory')
  const { path, label } = ORDER_KINDS[order.kind]
  return (
    <Link to={path.replace(':id', order.orderId)} className="inline-flex min-h-11 items-center underline">
      {t(label, { number: order.orderNumber, quantity: formatNumber(order.quantity) })}
    </Link>
  )
}

/** Lines posting leaves out because stock would fall below reserved: how they change the totals and who holds the stock. */
export function InventoryCountPostBlockedLines({ data }: { data: InventoryCountPostingPreview }) {
  const { t } = useTranslation('inventory')
  const { blocked, blockedValue, positionCount } = data
  return (
    <div role="alert" className="mt-2 space-y-2" data-testid="inventory-count-reserved-blocked">
      <p className="text-sm font-medium text-warning">{t('inventoryCounts.post.reservedBlocked', { count: blocked.length })}</p>
      <p className="text-sm" data-testid="inventory-count-reserved-difference">
        {t('inventoryCounts.post.reservedDifference', {
          count: blocked.length,
          total: positionCount + blocked.length,
          value: formatSignedCurrency(blockedValue),
        })}
      </p>
      <ul className="max-h-60 space-y-2 overflow-y-auto text-sm">
        {blocked.map((line) => (
          <li key={line.lineId}>
            <p className="font-medium">
              {line.sku} @ {line.locationCode}
            </p>
            <p className="text-muted-foreground">
              {t('inventoryCounts.post.reservedLine', {
                reserved: formatNumber(line.reservedQuantity),
                after: formatNumber(line.quantityAfterPosting),
              })}
            </p>
            {line.orders.length > 0 ? (
              <div className="flex flex-wrap gap-x-4">
                {line.orders.map((order) => (
                  <OrderLink key={order.orderId} order={order} />
                ))}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  )
}
