import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { InventoryItem } from '@/api/types'
import { useQuantityWithUnit } from '@/lib/inventory-unit'

type OnOrderItem = Pick<InventoryItem, 'quantity_on_order' | 'on_order_sources' | 'unit'>

export function hasOnOrder(item: Partial<OnOrderItem>): boolean {
  return (item.quantity_on_order ?? 0) > 0
}

/** "4 Stk." (in the item unit) plus one link per open order or shipped transfer; nothing when no quantity is on its way. */
export function OnOrderLinks({ item }: { item: Partial<OnOrderItem> }) {
  const { t } = useTranslation('inventory')
  const formatQuantity = useQuantityWithUnit()
  if (!hasOnOrder(item)) return null
  return (
    <div className="flex flex-col items-start gap-0.5" data-testid="on-order-links">
      <span className="font-medium">{formatQuantity(item.quantity_on_order ?? 0, item.unit)}</span>
      {(item.on_order_sources ?? []).map((source) => {
        const isOrder = source.kind === 'PURCHASE_ORDER'
        return (
          <Link
            key={`${source.kind}-${source.id}`}
            to={isOrder ? `/purchase-orders/${source.id}` : `/stock-transfers/${source.id}`}
            className="text-xs text-primary hover:underline max-sm:inline-flex max-sm:min-h-11 max-sm:items-center"
            onClick={(event) => event.stopPropagation()}
          >
            {t(isOrder ? 'partsList.onOrderPurchaseOrder' : 'partsList.onOrderTransfer', { number: source.number })}
            {' · '}
            {formatQuantity(source.quantity, item.unit)}
          </Link>
        )
      })}
    </div>
  )
}
