import type { VehicleSale, VehicleStockDetail } from '@/api/vehicle-stock'

export type SaleDeposit = {
  amount: number
  /** What is still to be collected; null without a price or for a cancelled or reversed sale. */
  rest: number | null
}

type SaleDepositInput = {
  sale: VehicleSale | undefined
  vehicle: Pick<VehicleStockDetail, 'reserved_for_customer_id' | 'reservation_deposit'> | undefined
  buyerId: string | undefined
  price: number
  tradeInAllowance: number | string | null | undefined
}

/** A draft follows the buyer's current reservation; a finalized sale keeps what was frozen on it. */
function depositAmount({ sale, vehicle, buyerId }: SaleDepositInput): number {
  const isDraft = !sale || sale.status === 'DRAFT'
  if (isDraft && vehicle?.reserved_for_customer_id) {
    return vehicle.reserved_for_customer_id === buyerId ? Number(vehicle.reservation_deposit ?? 0) : 0
  }
  // Without `vehicle_stock.read` the vehicle carries no reservation: the sale does.
  const sameBuyer = !isDraft || sale?.customer_id === buyerId
  return sameBuyer ? Number(sale?.reservation_deposit ?? 0) : 0
}

/** The amount still open on the gross price; a finalized sale already knows its amount due. */
function openAmount({ sale, price, tradeInAllowance }: SaleDepositInput): number | null {
  if (sale?.status === 'INVOICED') return Number(sale.amount_due_preview ?? sale.sale_price)
  if (sale && sale.status !== 'DRAFT') return null
  return price > 0 ? price - Number(tradeInAllowance ?? 0) : null
}

export function saleDeposit(input: SaleDepositInput): SaleDeposit | null {
  const amount = depositAmount(input)
  if (!(amount > 0)) return null
  const open = openAmount(input)
  return { amount, rest: open === null ? null : Math.round((open - amount) * 100) / 100 }
}
