import type { VehicleSale, VehicleStockDetail } from '@/api/vehicle-stock'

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
