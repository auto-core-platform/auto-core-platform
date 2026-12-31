import type { PurchaseCostType } from './cost-type'

export type PurchaseTaxCode = 'DOMESTIC' | 'INTRA_COMMUNITY' | 'REVERSE_CHARGE' | 'THIRD_COUNTRY'

export interface BillLine {
  tempId: string
  source: 'receipt' | 'manual'
  receiptId?: string
  receiptNumber?: string
  catalogItemId?: string
  purchaseOrderItemId?: string
  description: string
  quantity: number
  /** Quantity as typed (a minus must survive typing); unset while the value comes from the server or a part. */
  quantityText?: string
  unitCost: number
  /** Unit cost as typed; unset while the value comes from the server or a part. */
  unitCostText?: string
  /** Unit cost on the purchase order line; undefined for manual lines. */
  orderUnitCost?: number
  taxRate: number
  taxCode: PurchaseTaxCode
  /** Reference VAT rate (19 or 7) for DE IG/RC DATEV export; payable rate remains 0. */
  exportTaxRate?: 19 | 7 | null
  /** AUT-3274: unset follows the supplier default; null is "no cost type". */
  costType?: PurchaseCostType | null
  /** AUT-4302: line of the received e-invoice this line was made from. */
  eInvoiceLineNo?: number
  /** AUT-4302: the order line, or none, must still be chosen before posting. */
  assignmentOpen?: boolean
  /** AUT-4881: the received car this line bills; it has no cost type. */
  vehiclePurchaseId?: string
  /** Shown while the linked car is not among the offered ones. */
  vehicleLabel?: string
}

export interface ReceiptSummary {
  id: string
  number: string
  /** Site of the order; null for orders without a site. */
  siteName: string | null
  lineCount: number
  /** Order lines with nothing delivered yet (AUT-4594). */
  awaitedLineCount?: number
  pendingQuantity: number
  pendingAmount: number
  /** Distinct catalog units of the receipt's open lines, sorted. */
  units: string[]
  /** Supplier delivery notes booked on the order. */
  deliveryNoteNumbers: string[]
  /** Days (ISO) of the deliveries on offer, oldest first. */
  deliveryDates: string[]
  /** Part of the goods was received without a receipt document: its day is unknown (AUT-4880). */
  hasUndatedGoods: boolean
  /** False when nothing of the order arrived up to the chosen day. */
  hasOffer: boolean
  /** A line was received without a price: its cost is an estimate until the bill sets it. */
  priceEstimated: boolean
}

export interface StagedBillItem {
  id: string
  sku: string
  name: string
  /** Purchase cost (EK); 0 when unknown so the user must enter it. */
  unitCost: number
}

export type PurchaseBillSaveStatus = 'saved' | 'saving' | 'error' | 'invalid'

export type PurchaseBillSnapshot = {
  vendorId: string
  vendorInvoiceNumber: string
  invoiceDate: string
  dueDate: string
  /** The due date was not typed: the save takes it from the saved supplier's terms. */
  dueFollows?: boolean
  /** AUT-4613: chosen posting date; null = default. */
  postingDate?: string | null
  documentTotal: string
  lines: BillLine[]
  immediate?: boolean
}
