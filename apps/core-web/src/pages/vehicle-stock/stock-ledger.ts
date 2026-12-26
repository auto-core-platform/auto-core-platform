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

export type LedgerGroup = { purchaseId: string | null; entries: VehicleLedgerEntry[] }

/**
 * One group per Ankauf, in the API's booking order; the last group is the current one. Only a purchase
 * document's own receipt opens a group: a take-back, a cancellation or a correction stays with its Ankauf.
 */
export function groupLedgerByPurchase(entries: VehicleLedgerEntry[]): LedgerGroup[] {
  const groups: LedgerGroup[] = []
  for (const entry of entries) {
    const opens =
      entry.entry_type === 'PURCHASE' && !entry.reversal_of_id && Number(entry.amount) >= 0
    const purchaseId = opens ? (entry.vehicle_purchase_id ?? null) : null
    const group = groups.at(-1)
    if (!group || (purchaseId && group.purchaseId && purchaseId !== group.purchaseId)) {
      groups.push({ purchaseId, entries: [entry] })
      continue
    }
    group.purchaseId ??= purchaseId
    group.entries.push(entry)
  }
  return groups
}
