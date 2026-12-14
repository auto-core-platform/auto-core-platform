import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useVehicleStockDetail, type VehicleSale, type VehicleStockDetail } from '@/api/vehicle-stock'

/**
 * The vehicle as the sale itself delivers it (`vehicle_sale.read`), shaped like the stock detail the sale page uses.
 * Used when the member may not read the stock (`vehicle_stock.read`), so the page needs no stock request.
 */
export function vehicleFromSale(sale: VehicleSale | undefined): VehicleStockDetail | undefined {
  const vehicle = sale?.vehicle
  if (!sale || !vehicle) return undefined
  return {
    ...vehicle,
    cost_basis: sale.cost_basis_preview ?? 0,
    key_number: null,
    registration_certificate_no: null,
    reserved_for_customer_id: null,
    location_id: null,
    ledger_entries: [],
    purchases: [],
    sales: [],
    workshop_orders: [],
  }
}

/**
 * The vehicle of a sale and what the member may do with it. Without `vehicle_stock.read` the stock endpoint is never
 * asked (it would answer 403): the vehicle comes with the sale and `stockVehicleId` stays empty.
 */
export function useSaleVehicle(sale: VehicleSale | undefined, saleId: string, vehicleId: string) {
  const access = useAccess()
  const canOpenStock = can(access, 'vehicle_stock.read')
  const stockVehicleId = canOpenStock ? vehicleId : ''
  const { data: stockVehicle } = useVehicleStockDetail(stockVehicleId)
  return {
    vehicle: stockVehicle ?? vehicleFromSale(sale),
    stockVehicleId,
    canOpenStock,
    canUpdateSale: can(access, saleId === 'new' ? 'vehicle_sale.create' : 'vehicle_sale.update'),
  }
}
