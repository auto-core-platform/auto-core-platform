import { can, type Access } from '@/access/access'
import type { VehicleSale } from '@/api/vehicle-stock'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

/** The purchase page of a trade-in; null for a user who may not open it. */
export function tradeInPurchasePath(access: Access | null | undefined, purchaseId: string | null | undefined): string | null {
  if (!purchaseId || !can(access, 'vehicle_purchase.read')) return null
  return APP_ROUTE_PATHS.vehicleStockPurchaseDetail.replace(':id', purchaseId)
}

/** After the invoice, also a credited one, a trade-in that is still a draft waits to be booked in. */
function awaitsBookIn(sale: VehicleSale): boolean {
  return sale.trade_in_purchase?.status === 'DRAFT' && (sale.status === 'INVOICED' || sale.status === 'REVERSED')
}

/** The link a sale shows to its trade-in's purchase; null before the invoice unless it is booked in. */
export function tradeInSaleLink(access: Access, sale: VehicleSale) {
  const tradeIn = sale.trade_in_purchase
  const path = tradeInPurchasePath(access, tradeIn?.id)
  if (!tradeIn || !path) return null
  const toBookIn = awaitsBookIn(sale)
  if (!toBookIn && tradeIn.status !== 'RECEIVED') return null
  return { path, toBookIn, vehicle: `${tradeIn.make} ${tradeIn.model}` }
}
