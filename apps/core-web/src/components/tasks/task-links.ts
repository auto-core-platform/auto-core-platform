import type { StaffTaskLinkType } from '@/api/staff-tasks'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

const LINK_ROUTES: Record<StaffTaskLinkType, string> = {
  customer: APP_ROUTE_PATHS.customerDetail,
  vehicle: APP_ROUTE_PATHS.vehicleDetail,
  workshop_order: APP_ROUTE_PATHS.workshopOrderDetail,
  invoice: APP_ROUTE_PATHS.salesInvoiceDetail,
  sales_order: APP_ROUTE_PATHS.salesOrderDetail,
  vehicle_sale: APP_ROUTE_PATHS.vehicleStockSaleDetail,
}

export function staffTaskLinkHref(type: StaffTaskLinkType, id: string): string {
  return LINK_ROUTES[type].replace(/:\w+/, id)
}
