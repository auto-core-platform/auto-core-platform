import { can, type Access } from '@/access/access'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

/** The purchase page of a trade-in; null for a user who may not open it. */
export function tradeInPurchasePath(access: Access | null | undefined, purchaseId: string | null | undefined): string | null {
  if (!purchaseId || !can(access, 'vehicle_purchase.read')) return null
  return APP_ROUTE_PATHS.vehicleStockPurchaseDetail.replace(':id', purchaseId)
}
