import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { getErrorBody } from '@/lib/error-utils'
import { formatNumber } from '@/lib/format'

export type BlockingOrder = { id: string; number: string }

/** The workshop orders named by a STOCK_ADJUST_BELOW_RESERVED error (comma-joined numbers and ids). */
export function blockingOrdersOf(error: unknown): BlockingOrder[] {
  const body = getErrorBody(error) as { code?: string; orderNumbers?: unknown; orderIds?: unknown } | undefined
  if (body?.code !== 'STOCK_ADJUST_BELOW_RESERVED') return []
  const numbers = typeof body.orderNumbers === 'string' ? body.orderNumbers.split(', ') : []
  const ids = typeof body.orderIds === 'string' ? body.orderIds.split(',') : []
  return ids.flatMap((id, index) => (id && numbers[index] ? [{ id, number: numbers[index] }] : []))
}

/** Reserved quantity of the chosen bin, plus the orders that hold it once a correction was rejected. */
export function AdjustReservedInfo({ reserved, orders }: { reserved: number; orders: BlockingOrder[] }) {
  const { t } = useTranslation('inventory')
  if (reserved <= 0) return null
  return (
    <div className="text-xs text-muted-foreground" data-testid="adjust-reserved-stock">
      <p>{t('dialogs.adjustStock.reservedStock', { reserved: formatNumber(reserved) })}</p>
      {orders.length > 0 ? (
        <p className="flex flex-wrap items-center gap-x-2">
          <span>{t('dialogs.adjustStock.reservedFor')}</span>
          {orders.map((order) => (
            <Link
              key={order.id}
              to={`/workshop/orders/${order.id}`}
              className="inline-flex min-h-11 items-center font-medium text-primary underline"
            >
              {order.number}
            </Link>
          ))}
        </p>
      ) : null}
    </div>
  )
}
