import type { PurchaseInvoiceLine, PurchaseInvoiceLineDto, UnbilledReceiptItem } from '@/api/types'
import { generateId } from '@/lib/id'
import { formatNumber } from '@/lib/format'
import { parseEuroInput } from '@/lib/euro-input'
import { deliveryOffer, type DeliveryOffer } from './delivered-until'
import { grossCents, lineQuantityIssue, netCents } from './bill-line-signs'
import type { BillLine, PurchaseTaxCode, ReceiptSummary } from './types'
import { vehicleLabel } from './vehicle-lines'
import { parseUnitPrice } from '@/lib/unit-price'

export const DEFAULT_TAX_CODE: PurchaseTaxCode = 'DOMESTIC'

/** VAT policy of the active site's legal entity country (AUT-2883); the API rejects any other rate. */
export interface PurchaseTaxPolicy {
  country: 'AT' | 'DE'
  allowedRates: readonly number[]
  defaultRate: number
}

/** Austrian rates (AUT-1536): used until the policy of the active site has loaded. */
export const AT_TAX_POLICY: PurchaseTaxPolicy = { country: 'AT', allowedRates: [20, 13, 10, 0], defaultRate: 20 }
export const TAX_CODES: readonly PurchaseTaxCode[] = [
  'DOMESTIC',
  'INTRA_COMMUNITY',
  'REVERSE_CHARGE',
  'THIRD_COUNTRY',
]

export const EU_COUNTRIES = new Set([
  'AT', 'BE', 'BG', 'CY', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI', 'FR', 'GR', 'HR', 'HU', 'IE', 'IT', 'LT',
  'LU', 'LV', 'MT', 'NL', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK',
])

export interface LineTaxDefaults {
  taxRate: number
  taxCode: PurchaseTaxCode
}

/** Default rate and tax code of a new line from the supplier's country / VAT ID (AUT-1536); the home country is the policy's. */
export function taxDefaultsForVendor(
  vendor?: { address_country?: string | null; vat_id?: string | null } | null,
  policy: PurchaseTaxPolicy = AT_TAX_POLICY,
): LineTaxDefaults {
  const domestic = { taxRate: policy.defaultRate, taxCode: DEFAULT_TAX_CODE }
  const country = vendor?.address_country?.trim().toUpperCase()
  if (!country || country === policy.country) return domestic
  if (EU_COUNTRIES.has(country) && vendor?.vat_id?.trim()) {
    return { taxRate: 0, taxCode: 'INTRA_COMMUNITY' }
  }
  if (EU_COUNTRIES.has(country)) return domestic
  return { taxRate: 0, taxCode: 'THIRD_COUNTRY' }
}

/** Rates offered in the picker (only 0 % for non-domestic codes, the server rejects more); a stored legacy rate stays visible so it can be corrected. */
export function taxRateOptions(
  current: number,
  taxCode: PurchaseTaxCode = 'DOMESTIC',
  allowedRates: readonly number[] = AT_TAX_POLICY.allowedRates,
): number[] {
  const allowed: number[] = taxCode === 'DOMESTIC' ? [...allowedRates] : [0]
  return allowed.includes(current) ? allowed : [...allowed, current]
}

/** Non-domestic codes carry no domestic VAT on the bill: the rate follows. */
export function taxCodeUpdates(
  taxCode: PurchaseTaxCode,
  exportTaxRate?: BillLine['exportTaxRate'],
): Pick<BillLine, 'taxCode'> & Partial<BillLine> {
  if (taxCode === 'INTRA_COMMUNITY' || taxCode === 'REVERSE_CHARGE') {
    // A chosen 7 % survives a switch between IG and § 13b.
    return { taxCode, taxRate: 0, exportTaxRate: exportTaxRate ?? 19 }
  }
  return taxCode === 'DOMESTIC' ? { taxCode, exportTaxRate: null } : { taxCode, taxRate: 0, exportTaxRate: null }
}
export const AUTO_SAVE_DEBOUNCE_MS = 750

export function parseNumber(value: string, fallback = 0) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

/** The calendar day (`YYYY-MM-DD`) the API takes for bill dates; a date-only input is passed on as typed, never shifted by a time zone. */
export function toLocalDateIsoString(dateInput: string) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateInput)) return dateInput
  const parsed = new Date(dateInput)
  const day = Number.isNaN(parsed.getTime()) ? new Date() : parsed
  const month = String(day.getMonth() + 1).padStart(2, '0')
  const date = String(day.getDate()).padStart(2, '0')
  return `${day.getFullYear()}-${month}-${date}`
}

export interface BillTotals {
  subtotal: number
  taxTotal: number
  grandTotal: number
}

/** Net amount of a line in integer cents precision (quantity x unit cost). */
export function lineNetAmount(line: BillLine): number {
  return netCents(line) / 100
}

const toCents = (value: string | number) => Math.round(Number(value) * 100)

/**
 * Totals of a saved bill as the server calculated them (AUT-2570). The payable is the server's `total_amount`;
 * the net is the sum of the stored line nets in integer cents and the tax is the difference.
 * Null while the server has not returned a total (a bill not created yet).
 */
export function serverBillTotals(
  invoice: { total_amount?: string | null; lines?: { quantity: string; unit_price: string }[] } | null | undefined,
): BillTotals | null {
  if (!invoice || invoice.total_amount == null || !Number.isFinite(Number(invoice.total_amount))) return null
  const grand = toCents(invoice.total_amount)
  const net = (invoice.lines ?? []).reduce(
    (sum, line) => sum + netCents({ quantity: Number(line.quantity), unitCost: Number(line.unit_price) }),
    0,
  )
  return { subtotal: net / 100, taxTotal: (grand - net) / 100, grandTotal: grand / 100 }
}

/** Totals of the lines as typed, rounded per line like the server does (AUT-3273). */
export function localBillTotals(lines: BillLine[]): BillTotals {
  const net = lines.reduce((sum, line) => sum + netCents(line), 0)
  const gross = grossCents(lines)
  return { subtotal: net / 100, taxTotal: (gross - net) / 100, grandTotal: gross / 100 }
}

/** What the amounts of a bill depend on, whatever the order of the lines. */
const amountKey = (lines: BillLine[]) =>
  lines
    .map((line) => `${netCents(line)}/${grossCents([line])}`)
    .sort()
    .join()

/** A line with a missing or unreadable price or quantity cannot be saved, so it has no amount yet. */
const hasOpenAmount = (lines: BillLine[]) =>
  hasUnreadableAmount('', lines) || hasMissingUnitCost(lines) || lines.some((line) => lineQuantityIssue(line) !== null)

/**
 * Totals on screen (AUT-3273): the server's once it has stored these amounts, until then the browser's
 * own. With an open amount the saved totals stay. Null while there is nothing to show.
 */
export function billTotals(
  saved: { total_amount?: string | null; lines?: PurchaseInvoiceLine[] } | null | undefined,
  lines: BillLine[],
): BillTotals | null {
  const server = serverBillTotals(saved)
  if (hasOpenAmount(lines)) return server
  if (server && amountKey(mapInvoiceLinesToBillLines(saved?.lines ?? [])) === amountKey(lines)) return server
  return lines.length > 0 ? localBillTotals(lines) : null
}

/** The gross amount typed from the paper bill ("1.234,56", "3.000"); null when empty or unreadable. */
export function parseDocumentTotal(value: string): number | null {
  return parseEuroInput(value)
}

/** Typed text that is not a readable euro amount; an empty field is not invalid. */
export function isUnreadableAmount(value: string | undefined): boolean {
  return Boolean(value?.trim()) && parseEuroInput(value ?? '') === null
}

/** Typed unit cost that is not a readable price with up to 4 decimals. */
export function isUnreadableUnitCost(value: string | undefined): boolean {
  return Boolean(value?.trim()) && parseUnitPrice(value ?? '') === null
}

/** Any unreadable money field blocks autosave, create and post (AUT-3252). */
export function hasUnreadableAmount(documentTotal: string, lines: BillLine[]): boolean {
  return isUnreadableAmount(documentTotal) || lines.some((line) => isUnreadableUnitCost(line.unitCostText))
}

/** Unit cost as shown in its field: the typed text, else the stored value; empty while a required price is missing. */
export function unitCostInputValue(line: BillLine): string {
  if (line.unitCostText !== undefined) return line.unitCostText
  if (!(line.unitCost > 0) && isUnitCostRequired(line)) return ''
  return formatNumber(line.unitCost, { maximumFractionDigits: 4, useGrouping: false })
}

/** Line updates for typed unit cost text; an unreadable value counts as no price, never as a guess. */
export function unitCostUpdates(text: string): Pick<BillLine, 'unitCost' | 'unitCostText'> {
  return { unitCostText: text, unitCost: parseUnitPrice(text) ?? 0 }
}

/** Gross amount to look for a similar bill (AUT-3253): the paper total, else the total of the lines. */
export function billMatchAmount(documentTotal: string, lines: BillLine[]): number | null {
  const entered = parseDocumentTotal(documentTotal)
  if (entered !== null) return entered
  const cents = grossCents(lines)
  return cents > 0 ? cents / 100 : null
}

/** Stored decimal string ("133.20") as the user types it in the app locale ("133,20"); '' when unset. */
export function formatDocumentTotalInput(stored: string | null | undefined): string {
  if (!stored || !Number.isFinite(Number(stored))) return ''
  return formatNumber(stored, { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false })
}

/** Document total minus calculated total in cents precision; null while no document total is entered. */
export function calculateTotalDifference(documentTotal: string, grandTotal: number): number | null {
  const entered = parseDocumentTotal(documentTotal)
  if (entered === null) return null
  return (Math.round(entered * 100) - Math.round(grandTotal * 100)) / 100
}

/** An order line with nothing delivered and unbilled: it is billed before the goods (AUT-4594). */
const isAwaitedOnly = (item: UnbilledReceiptItem) => item.quantityPending <= 0 && (item.quantityAwaited ?? 0) > 0

const mergeUnique = (current: string[], added: string[]) => [...new Set([...current, ...added])]

/** Counts the line as ordered or delivered; false when nothing of it belongs into the summary. */
function countLine(summary: ReceiptSummary, item: UnbilledReceiptItem, isOffered: boolean): boolean {
  if (isAwaitedOnly(item)) {
    summary.awaitedLineCount = (summary.awaitedLineCount ?? 0) + 1
    return true
  }
  if (isOffered) summary.lineCount += 1
  return isOffered
}

/** Delivery notes of the line; with a day only those of the deliveries on offer. */
function deliveryNotesOf(item: UnbilledReceiptItem, offer: DeliveryOffer, until: string): string[] {
  if (!until) return item.deliveryNoteNumbers ?? []
  return offer.deliveries.flatMap((delivery) => delivery.deliveryNoteNumber ?? [])
}

/** Adds one order line to the summary of its order; with a day only what arrived up to it. */
function addToSummary(summary: ReceiptSummary, item: UnbilledReceiptItem, until: string): void {
  const offer = deliveryOffer(item, until)
  const isOffered = !until || offer.quantity > 0
  if (!countLine(summary, item, isOffered)) return
  summary.hasOffer ||= isOffered
  summary.pendingQuantity += offer.quantity
  summary.pendingAmount += offer.quantity * (item.lastUnitCost ?? 0)
  summary.priceEstimated ||= Boolean(item.priceEstimated)
  // Lines of one order can arrive on different delivery notes.
  summary.deliveryNoteNumbers = mergeUnique(summary.deliveryNoteNumbers, deliveryNotesOf(item, offer, until))
  summary.deliveryDates = mergeUnique(
    summary.deliveryDates,
    offer.deliveries.map((delivery) => delivery.receivedOn),
  ).sort()
  summary.hasUndatedGoods ||= offer.hasUndated
  summary.units = mergeUnique(summary.units, [item.unit]).sort()
}

/** One entry per order. With a day (`until`) an order without a delivery up to it stays in the list with `hasOffer: false`. */
export function groupReceiptSummaries(unbilledItems: UnbilledReceiptItem[], until = ''): ReceiptSummary[] {
  const grouped = new Map<string, ReceiptSummary>()

  for (const item of unbilledItems) {
    const summary = grouped.get(item.purchaseOrderId) ?? {
      id: item.purchaseOrderId,
      number: item.purchaseOrderNumber,
      siteName: item.siteName ?? null,
      lineCount: 0,
      pendingQuantity: 0,
      pendingAmount: 0,
      units: [],
      deliveryNoteNumbers: [],
      deliveryDates: [],
      hasUndatedGoods: false,
      hasOffer: false,
      priceEstimated: false,
    }
    addToSummary(summary, item, until)
    grouped.set(item.purchaseOrderId, summary)
  }

  return Array.from(grouped.values()).sort((a, b) => a.number.localeCompare(b.number))
}

/**
 * AUT-4592: receipt lines of the bill that are not among the receipts of the bill's company.
 * The server offers every pending item and every item already on the bill, so a missing one is foreign.
 */
export function findForeignReceiptLines(
  lines: BillLine[],
  unbilledItems: ReadonlyArray<{ purchaseOrderItemId: string }>,
): BillLine[] {
  const offered = new Set(unbilledItems.map((item) => item.purchaseOrderItemId))
  return lines.filter((line) => line.purchaseOrderItemId && !offered.has(line.purchaseOrderItemId))
}

/** The unit to print after a summed quantity; null when units are mixed (no sum across units). */
export function receiptQuantityUnit(units: string[]): string | null {
  return units.length === 1 ? units[0] : null
}

/** Quantity, net amount and line count a receipt contributes to the bill being edited. */
export function summarizeReceiptInBill(
  lines: BillLine[],
  receiptId: string,
  unitByItemId: ReadonlyMap<string, string>,
) {
  const own = lines.filter((line) => line.receiptId === receiptId)
  const units = new Set<string>()
  for (const line of own) {
    const unit = line.purchaseOrderItemId ? unitByItemId.get(line.purchaseOrderItemId) : undefined
    if (unit) units.add(unit)
  }
  return {
    units: Array.from(units).sort(),
    lineCount: own.length,
    quantity: own.reduce((sum, line) => sum + line.quantity, 0),
    amount: own.reduce((sum, line) => sum + line.quantity * line.unitCost, 0),
  }
}

function parseOrderUnitCost(value: string | null | undefined): number | undefined {
  if (value == null) return undefined
  const parsed = parseFloat(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

export function mapInvoiceLinesToBillLines(lines: PurchaseInvoiceLine[]): BillLine[] {
  return lines.map((line) => ({
    tempId: line.id,
    source: line.purchase_order_item_id ? 'receipt' : 'manual',
    receiptId: line.purchase_order_item?.purchase_order?.id,
    receiptNumber: line.purchase_order_item?.purchase_order?.order_number,
    purchaseOrderItemId: line.purchase_order_item_id ?? undefined,
    description: line.description,
    quantity: parseFloat(line.quantity),
    unitCost: parseFloat(line.unit_price),
    orderUnitCost: parseOrderUnitCost(line.purchase_order_item?.unit_cost),
    // Prisma Decimal arrives as a JSON string ("20"); the DTO needs a number.
    taxRate: Number(line.tax_rate),
    taxCode: line.tax_code ?? DEFAULT_TAX_CODE,
    ...exportTaxRateOf(line.export_tax_rate),
    ...(line.cost_type === undefined ? {} : { costType: line.cost_type }),
    ...(line.e_invoice_line_no == null ? {} : { eInvoiceLineNo: line.e_invoice_line_no }),
    ...(line.assignment_open ? { assignmentOpen: true } : {}),
    ...linkedVehicleOf(line),
  }))
}

function linkedVehicleOf(line: PurchaseInvoiceLine): Pick<BillLine, 'vehiclePurchaseId' | 'vehicleLabel'> {
  if (!line.vehicle_purchase_id) return {}
  const car = line.vehicle_purchase
  return {
    vehiclePurchaseId: line.vehicle_purchase_id,
    ...(car
      ? { vehicleLabel: vehicleLabel({ vehicle: `${car.make} ${car.model}`, purchase_number: car.purchase_number }) }
      : {}),
  }
}

/** A line that bills a car has no cost type. Still unknown (supplier not loaded) is left out: the API then presets its default. */
function costFields(costType: BillLine['costType'], vehiclePurchaseId: string | undefined) {
  if (vehiclePurchaseId) return { vehiclePurchaseId, costType: null }
  return costType === undefined ? {} : { costType }
}

/** Like `tax_rate`, the stored reference rate arrives as a string ("7"). */
function exportTaxRateOf(value: unknown): Pick<BillLine, 'exportTaxRate'> {
  const rate = Number(value)
  return rate === 19 || rate === 7 ? { exportTaxRate: rate } : {}
}

/** `supplierDefault` is what the form shows for a line without a choice; it is saved as shown. */
export function buildInvoiceItems(
  lines: BillLine[],
  supplierDefault?: BillLine['costType'],
): PurchaseInvoiceLineDto[] {
  return lines.map(({ costType = supplierDefault, ...line }) => ({
    purchaseOrderItemId: line.purchaseOrderItemId,
    description: line.description.trim(),
    quantity: Number(line.quantity),
    unitPrice: Number(line.unitCost),
    taxRate: Number(line.taxRate),
    taxCode: line.taxCode,
    ...(line.exportTaxRate != null ? { exportTaxRate: line.exportTaxRate } : {}),
    ...costFields(costType, line.vehiclePurchaseId),
    ...(line.eInvoiceLineNo == null
      ? {}
      : { eInvoiceLineNo: line.eInvoiceLineNo, assignmentOpen: Boolean(line.assignmentOpen) }),
  }))
}

export function applyBillLineUpdates(line: BillLine, updates: Partial<BillLine>): BillLine {
  const nextLine = { ...line, ...updates }
  if (nextLine.unitCost < 0) nextLine.unitCost = 0
  if (nextLine.taxRate < 0) nextLine.taxRate = 0
  return nextLine
}

export function appendFreeTextLine(
  currentLines: BillLine[],
  description: string,
  taxDefaults: LineTaxDefaults,
  overrides: Partial<BillLine> = {},
): BillLine[] {
  const trimmed = description.trim()
  if (!trimmed) return currentLines
  return [
    ...currentLines,
    {
      tempId: generateId(),
      source: 'manual',
      description: trimmed,
      quantity: 1,
      unitCost: 0,
      ...taxDefaults,
      ...overrides,
    },
  ]
}

/** True when both yyyy-MM-dd dates are set and the due date lies before the bill date. */
export function isDueBeforeInvoiceDate(invoiceDate: string, dueDate: string): boolean {
  return Boolean(invoiceDate && dueDate && dueDate < invoiceDate)
}

/**
 * A price must be typed in for manual lines and for receipt lines whose order line has no price (EK fehlt).
 * A line of an e-invoice has the price of the file, which may be 0.
 */
export function isUnitCostRequired(line: Pick<BillLine, 'source' | 'orderUnitCost' | 'eInvoiceLineNo'>): boolean {
  if (line.eInvoiceLineNo != null) return false
  return line.source === 'manual' || line.orderUnitCost === undefined
}

/** A line that needs a price but has none must be filled in before saving. */
export function hasMissingUnitCost(lines: BillLine[]): boolean {
  return lines.some((line) => isUnitCostRequired(line) && !(line.unitCost > 0))
}

/** Purchase cost (EK) of an inventory item; 0 = unknown (never fall back to the retail price). */
export function purchaseCostOf(item: { cost_price?: number | null }): number {
  const cost = Number(item.cost_price ?? 0)
  return Number.isFinite(cost) && cost > 0 ? cost : 0
}

/** Mirrors the purchase invoice caps in core-api (purchase/purchase-invoice.helpers.ts). */
const MAX_BILL_QTY = 99999
const MAX_BILL_UNIT_COST = 99999.99
const MAX_BILL_TOTAL = 99999999.99

type BillLineLimitError = { key: 'qty' | 'unitCost' | 'total'; max: number }

/** First cap the line exceeds, so the row can say why the bill would be rejected. */
export function getBillLineLimitError(line: BillLine): BillLineLimitError | null {
  if (Math.abs(line.quantity) > MAX_BILL_QTY) return { key: 'qty', max: MAX_BILL_QTY }
  if (Math.abs(line.unitCost) > MAX_BILL_UNIT_COST) return { key: 'unitCost', max: MAX_BILL_UNIT_COST }
  const lineTotal = line.quantity * line.unitCost * (1 + line.taxRate / 100)
  if (Math.abs(lineTotal) > MAX_BILL_TOTAL) return { key: 'total', max: MAX_BILL_TOTAL }
  return null
}
