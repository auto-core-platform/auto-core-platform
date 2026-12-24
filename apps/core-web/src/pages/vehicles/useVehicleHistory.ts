import { fetchVehicleHistoryPage } from '@/api/vehicles'
import { useHistoryPages } from '@/hooks/useHistoryPages'
import type { VehicleDetailResponse, VehicleInvoiceSummary, VehicleWorkshopOrderSummary } from './vehicle-detail-model'

async function fetchInvoices(vehicleId: string, page: number) {
  const next = await fetchVehicleHistoryPage<VehicleDetailResponse>(vehicleId, page)
  return next.invoices ?? []
}

async function fetchWorkshopOrders(vehicleId: string, page: number) {
  const next = await fetchVehicleHistoryPage<VehicleDetailResponse>(vehicleId, page)
  return next.workshop_orders ?? []
}

/** Invoice and workshop order history of the vehicle record; older pages load on demand. */
export function useVehicleHistory(vehicle: VehicleDetailResponse) {
  const invoices = useHistoryPages<VehicleInvoiceSummary>(
    vehicle.id,
    vehicle.invoices ?? [],
    vehicle.invoices_meta?.totalCount,
    fetchInvoices,
  )
  const workshopOrders = useHistoryPages<VehicleWorkshopOrderSummary>(
    vehicle.id,
    vehicle.workshop_orders ?? [],
    vehicle.workshop_orders_meta?.totalCount,
    fetchWorkshopOrders,
  )
  return { invoices, workshopOrders }
}
