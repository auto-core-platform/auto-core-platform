import type { TFunction } from 'i18next'
import { formatQuantityLocalized } from '@/lib/format/display'
import type { SalesHold } from './sales-order-stock'

/** "1 reserviert für SO-2026-1001"; empty when no other order holds the part. */
export function salesHoldText(heldBy: readonly SalesHold[] | undefined, t: TFunction<'sales'>, language: string): string {
  if (!heldBy?.length) return ''
  const quantity = heldBy.reduce((sum, hold) => sum + hold.quantity, 0)
  return t('orders.create.stock.reserved', {
    quantity: formatQuantityLocalized(Math.round(quantity * 1000) / 1000, language),
    orders: heldBy.map((hold) => hold.order_number).join(', '),
  })
}
