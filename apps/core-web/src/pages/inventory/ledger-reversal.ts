import { generatePath } from 'react-router-dom'
import type { InventoryTransaction } from '@/api/types'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

/** A goods receipt typed in by hand (not booked by an order, count or credit note). */
export function isManualReceipt(transaction: InventoryTransaction): boolean {
  const kind = transaction.reference?.kind
  return (
    transaction.type === 'PURCHASE_RECEIPT' &&
    Number(transaction.quantity) > 0 &&
    (kind === 'MANUAL_RECEIPT' || kind === 'DELIVERY_NOTE')
  )
}

/** The order page where a receipt from a purchase order is reversed; null for every other row. */
export function purchaseOrderReversalPath(transaction: InventoryTransaction): string | null {
  const reference = transaction.reference
  if (
    transaction.type !== 'PURCHASE_RECEIPT' ||
    Number(transaction.quantity) <= 0 ||
    transaction.reversed_by_transaction_id ||
    reference?.kind !== 'PURCHASE_ORDER' ||
    !reference.document_id
  ) {
    return null
  }
  return generatePath(APP_ROUTE_PATHS.purchaseOrderDetail, { id: reference.document_id })
}
