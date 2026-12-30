import type { VehicleSale, VehicleStockDetail } from '@/api/vehicle-stock'

export type SaleDeposit = {
  amount: number
  /** What is still to be collected; null without a price or for a cancelled or reversed sale. */
  rest: number | null
  /** AUT-4791: there is a rest, but the loan amount of the trade-in is missing to say how much. */
  restUnknown?: true
}

type SaleDepositInput = {
  sale: VehicleSale | undefined
  vehicle: Pick<VehicleStockDetail, 'reserved_for_customer_id' | 'reservation_deposit'> | undefined
  buyerId: string | undefined
  price: number
  tradeInAllowance: number | string | null | undefined
}

const isDraftSale = (sale: VehicleSale | undefined) => !sale || sale.status === 'DRAFT'

/** What the vehicle's current reservation says; null when it carries none (no `vehicle_stock.read`, or released). */
function reservedDeposit({ vehicle, buyerId }: SaleDepositInput): number | null {
  if (!vehicle?.reserved_for_customer_id) return null
  return vehicle.reserved_for_customer_id === buyerId ? Number(vehicle.reservation_deposit ?? 0) : 0
}

/** A draft follows the buyer's current reservation; a finalized sale keeps what was frozen on it. */
function depositAmount(input: SaleDepositInput): number {
  const { sale, buyerId } = input
  if (!isDraftSale(sale)) return Number(sale?.reservation_deposit ?? 0)
  const reserved = reservedDeposit(input)
  if (reserved !== null) return reserved
  return sale?.customer_id === buyerId ? Number(sale?.reservation_deposit ?? 0) : 0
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
  const { sale } = input
  const loanUnknown = sale?.trade_in_loan?.bank_amount === null
  if (loanUnknown && (sale.status === 'DRAFT' || sale.status === 'INVOICED')) {
    return { amount, rest: null, restUnknown: true }
  }
  const open = openAmount(input)
  return { amount, rest: open === null ? null : Math.round((open - amount) * 100) / 100 }
}
