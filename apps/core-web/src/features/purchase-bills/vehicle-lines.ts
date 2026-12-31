import type { LinkableVehiclePurchase } from '@/api/linkable-vehicle-purchases'
import type { BillLine } from './types'

/** Like the server compares bill numbers: case and spaces do not count. */
const normalizeNumber = (value: string) => value.replace(/\s+/g, '').toLowerCase()

export const vehicleLabel = (purchase: { vehicle: string; purchase_number: string }) =>
  `${purchase.vehicle} · ${purchase.purchase_number}`

/** Only a purchase with shown VAT has VAT on its bill; the server refuses any other rate. */
const vehicleTaxRate = (purchase: LinkableVehiclePurchase, standardRate: number) =>
  purchase.tax_basis === 'VAT_SHOWN' ? standardRate : 0

/** Net purchase price; undefined for users who may not see it. */
function netPrice(purchase: LinkableVehiclePurchase, standardRate: number): number | undefined {
  if (purchase.purchase_price === undefined) return undefined
  const gross = Math.round(Number(purchase.purchase_price) * 100)
  const rate = vehicleTaxRate(purchase, standardRate)
  return (gross - Math.round((gross * rate) / (100 + rate))) / 100
}

const hasPrice = (line: BillLine) => line.unitCost > 0 || Boolean(line.unitCostText?.trim())

/** Price and VAT of the purchase for a line typed by hand; what an e-invoice says stays. */
function purchaseAmounts(line: BillLine, purchase: LinkableVehiclePurchase, standardRate: number): Partial<BillLine> {
  if (line.eInvoiceLineNo != null) return {}
  const unitCost = netPrice(purchase, standardRate)
  return {
    ...(line.taxCode === 'DOMESTIC' ? { taxRate: vehicleTaxRate(purchase, standardRate) } : {}),
    ...(unitCost === undefined || hasPrice(line) ? {} : { unitCost, unitCostText: undefined }),
  }
}

export function linkVehicleUpdates(
  line: BillLine,
  purchase: LinkableVehiclePurchase,
  standardRate: number,
): Partial<BillLine> {
  return {
    vehiclePurchaseId: purchase.id,
    vehicleLabel: vehicleLabel(purchase),
    ...(line.assignmentOpen ? { assignmentOpen: false } : {}),
    ...purchaseAmounts(line, purchase, standardRate),
  }
}

/** Values of a new line that bills the car; shown VAT is domestic VAT whatever the supplier's default is. */
export function newVehicleLine(purchase: LinkableVehiclePurchase, standardRate: number): Partial<BillLine> {
  const taxRate = vehicleTaxRate(purchase, standardRate)
  const unitCost = netPrice(purchase, standardRate)
  return {
    vehiclePurchaseId: purchase.id,
    vehicleLabel: vehicleLabel(purchase),
    taxRate,
    ...(taxRate > 0 ? { taxCode: 'DOMESTIC' } : {}),
    ...(unitCost === undefined ? {} : { unitCost }),
  }
}

export const UNLINK_VEHICLE: Partial<BillLine> = { vehiclePurchaseId: undefined, vehicleLabel: undefined }

/** Cars a line may name: its own and those no other line names. */
export function vehiclesForLine(line: BillLine, lines: BillLine[], purchases: LinkableVehiclePurchase[]) {
  const taken = new Set(lines.filter((other) => other !== line).map((other) => other.vehiclePurchaseId))
  return purchases.filter((purchase) => !taken.has(purchase.id))
}

/** Cars whose seller invoice has the number of this bill and that no line names yet. */
export function proposedVehicles(billNumber: string, lines: BillLine[], purchases: LinkableVehiclePurchase[]) {
  const number = normalizeNumber(billNumber)
  if (!number) return []
  const linked = new Set(lines.map((line) => line.vehiclePurchaseId))
  return purchases.filter(
    (purchase) => normalizeNumber(purchase.seller_invoice_number ?? '') === number && !linked.has(purchase.id),
  )
}

export const canNameVehicle = (line: BillLine) => !line.purchaseOrderItemId && line.quantity > 0

/** The line a proposed car belongs to: 'new' on a bill without one, null when only the user can tell. */
export function proposalTarget(
  lines: BillLine[],
  purchase: LinkableVehiclePurchase,
  standardRate: number,
): BillLine | 'new' | null {
  const open = lines.filter((line) => canNameVehicle(line) && !line.vehiclePurchaseId)
  if (open.length === 0) return 'new'
  const price = netPrice(purchase, standardRate)
  const samePrice = open.filter((line) => Math.round(line.quantity * line.unitCost * 100) / 100 === price)
  if (samePrice.length === 1) return samePrice[0]
  return open.length === 1 ? open[0] : null
}
