import type { DirectReceiptOpenLine, DirectReceiptPayload } from '@/api/direct-receipt'
import { readAmount } from '@/lib/amount-input'
import { checkQuantity } from '../quantity-input'

export interface DraftLine {
  catalogItemId: string
  sku: string
  name: string
  unit: string
  qtyText: string
  priceText: string
}

export interface DraftJob {
  id: string
  orderNumber: string
  label: string
}

/** Chosen order line per part; '' books the part on a new order. */
export type LineChoices = Record<string, string>

export type BlockReason = 'vendor' | 'deliveryNote' | 'lines' | 'lineValues' | 'warehouse'

export function lineQuantity(line: DraftLine) {
  return checkQuantity(line.qtyText, line.unit)
}

/** The typed price: null when left empty (it follows with the bill), undefined when unreadable or negative. */
export function linePrice(line: DraftLine): number | null | undefined {
  const price = readAmount(line.priceText)
  return typeof price === 'number' && price < 0 ? undefined : price
}

export function blockReason(input: {
  vendorId: string
  deliveryNoteNumber: string
  lines: DraftLine[]
  warehouseMissing: boolean
}): BlockReason | null {
  if (!input.vendorId) return 'vendor'
  if (!input.deliveryNoteNumber.trim()) return 'deliveryNote'
  if (input.lines.length === 0) return 'lines'
  const unreadable = input.lines.some((line) => lineQuantity(line).error !== null || linePrice(line) === undefined)
  if (unreadable) return 'lineValues'
  return input.warehouseMissing ? 'warehouse' : null
}

/** Whether booking on this open line also puts the part aside for the chosen job (mirrors the API rule). */
export function reservesForJob(openLine: DirectReceiptOpenLine, line: DraftLine, job: DraftJob): boolean {
  // Goods of a customer order's line are set aside for that order.
  if (openLine.salesOrderNumber !== null) return false
  if (openLine.jobOrderNumber !== null) return openLine.jobOrderNumber === job.orderNumber
  return (lineQuantity(line).value ?? 0) >= openLine.openQuantity
}

/** The order line's own cost, when the typed one differs from it and is therefore not used. */
export function keptOrderCost(openLine: DirectReceiptOpenLine, line: DraftLine): number | null {
  const typed = linePrice(line)
  return openLine.unitCost !== null && typeof typed === 'number' && typed !== openLine.unitCost ? openLine.unitCost : null
}

/** The first open line is proposed; with a job only one that serves the job, else a new order. */
export function defaultChoices(
  openLines: DirectReceiptOpenLine[],
  lines: DraftLine[],
  job: DraftJob | null,
): LineChoices {
  return Object.fromEntries(
    lines.map((line) => {
      const match = openLines.find(
        (open) => open.catalogItemId === line.catalogItemId && (!job || reservesForJob(open, line, job)),
      )
      return [line.catalogItemId, match?.purchaseOrderItemId ?? '']
    }),
  )
}

export function toPayload(input: {
  vendorId: string
  deliveryNoteNumber: string
  receivedOn: string
  job: DraftJob | null
  warehouseRootId: string
  lines: DraftLine[]
  choices: LineChoices
}): DirectReceiptPayload {
  return {
    vendorId: input.vendorId,
    deliveryNoteNumber: input.deliveryNoteNumber.trim(),
    receivedOn: input.receivedOn || undefined,
    workshopOrderId: input.job?.id,
    warehouseRootId: input.warehouseRootId || undefined,
    lines: input.lines.map((line) => ({
      catalogItemId: line.catalogItemId,
      quantity: lineQuantity(line).value ?? 0,
      unitCost: linePrice(line) ?? undefined,
      purchaseOrderItemId: input.choices[line.catalogItemId] || undefined,
    })),
  }
}
