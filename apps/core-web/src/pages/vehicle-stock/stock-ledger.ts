import type { VehicleLedgerEntry, VehicleStockDetail } from '@/api/vehicle-stock'

export type LedgerReceipt = { to: string; label: string } | null

/** Resolves the receipt of a ledger entry from the documents already loaded with the vehicle. */
export function ledgerReceipt(entry: VehicleLedgerEntry, vehicle: VehicleStockDetail): LedgerReceipt {
  if (entry.vehicle_purchase_id) {
    const purchase = vehicle.purchases?.find((p) => p.id === entry.vehicle_purchase_id)
    if (purchase) return { to: `/vehicle-stock/purchases/${purchase.id}`, label: purchase.purchase_number }
  }
  if (entry.workshop_order_id) {
    const order = vehicle.workshop_orders?.find((o) => o.id === entry.workshop_order_id)
    if (order) return { to: `/workshop/orders/${order.id}`, label: order.order_number }
  }
  if (entry.vehicle_sale_id) {
    const sale = vehicle.sales?.find((s) => s.id === entry.vehicle_sale_id)
    if (sale) return { to: `/vehicle-stock/sales/${sale.id}`, label: sale.sale_number }
  }
  return null
}
