import type { ConfirmedVehicleSale, VehicleSale, VehicleSaleLine } from '@/api/vehicle-stock'

type SaleWithLines = Pick<VehicleSale, 'sale_price' | 'lines'>

/** The positions besides the car itself. */
export function extraLines(sale: Pick<VehicleSale, 'lines'> | undefined): VehicleSaleLine[] {
  return sale?.lines?.filter((line) => line.line_type !== 'VEHICLE') ?? []
}

/** AUT-4550: money paid in the buyer's name; in the total, not in the sale price. */
export function isPassThrough(line: Pick<VehicleSaleLine, 'tax_rule'>): boolean {
  return line.tax_rule === 'PASS_THROUGH'
}

/** AUT-4550/4555: neither money paid for the buyer nor NoVA is revenue. */
export function isNonRevenue(line: Pick<VehicleSaleLine, 'tax_rule'>): boolean {
  return isPassThrough(line) || line.tax_rule === 'NOVA'
}

/** The car's own position while the sale has further ones: its price is then saved there, not on the sale. */
export function carLineWithExtras(sale: Pick<VehicleSale, 'lines'> | undefined): VehicleSaleLine | null {
  if (extraLines(sale).length === 0) return null
  return sale?.lines?.find((line) => line.line_type === 'VEHICLE') ?? null
}

/** What the price field shows: the car alone, without further positions. */
export function storedCarPrice(sale: SaleWithLines): string | number {
  return carLineWithExtras(sale)?.unit_price_gross ?? sale.sale_price
}

/** A position's effect on the total: a discount is stored positive and takes away. */
export function signedLineTotal(line: VehicleSaleLine): number {
  return line.line_type === 'DISCOUNT' ? -Number(line.total_gross) : Number(line.total_gross)
}

/** What the buyer pays for the car price as typed, with the stored further positions. */
export function saleTotal(sale: Pick<VehicleSale, 'lines'> | undefined, carPrice: number): number {
  if (!carPrice) return carPrice
  const cents = extraLines(sale).reduce(
    (sum, line) => sum + Math.round(signedLineTotal(line) * 100),
    Math.round(carPrice * 100),
  )
  return cents / 100
}

/** The sale price the server stores: the total without the money paid for the buyer and NoVA. */
export function saleRevenueTotal(sale: Pick<VehicleSale, 'lines'> | undefined, carPrice: number): number {
  const total = saleTotal(sale, carPrice)
  if (!total) return total
  const nonRevenueCents = extraLines(sale)
    .filter(isNonRevenue)
    .reduce((sum, line) => sum + Math.round(Number(line.total_gross) * 100), 0)
  return (Math.round(total * 100) - nonRevenueCents) / 100
}

/** The further positions as the confirmation saw them; omitted for a sale with only the car. */
export function confirmedLines(sale: Pick<VehicleSale, 'lines'> | undefined): ConfirmedVehicleSale['lines'] {
  const extras = extraLines(sale)
  if (extras.length === 0) return undefined
  return extras.map((line) => ({
    id: line.id ?? '',
    description: line.description,
    quantity: Number(line.quantity),
    total_gross: Number(line.total_gross),
  }))
}

/** The number of the open internal order the positions are on, or null. */
export function openOrderNumber(lines: VehicleSale['lines']): string | null {
  return lines?.find((line) => line.internal_order?.open)?.internal_order?.order_number ?? null
}

/** Whether a position still has to go on the internal order: fitting, or an accessory from the parts store. */
export function awaitsInternalOrder(line: NonNullable<VehicleSale['lines']>[number]): boolean {
  if (line.internal_order) return false
  return line.line_type === 'FITTING' || (line.line_type === 'ACCESSORY' && Boolean(line.catalog_item_id))
}
