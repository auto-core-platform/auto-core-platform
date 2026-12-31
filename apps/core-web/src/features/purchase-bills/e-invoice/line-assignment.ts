import type { UnbilledReceiptItem } from '@/api/types'
import type { BillLine } from '../types'
import { UNLINK_VEHICLE } from '../vehicle-lines'

/** A line of the file nobody has assigned yet blocks posting. */
export function openAssignmentCount(lines: ReadonlyArray<{ assignmentOpen?: boolean }>): number {
  return lines.filter((line) => line.assignmentOpen).length
}

/** Lines made from the file: their order lines are chosen per line, not in the receipt picker. */
export function hasFileLines(lines: ReadonlyArray<Pick<BillLine, 'eInvoiceLineNo'>>): boolean {
  return lines.some((line) => line.eInvoiceLineNo != null)
}

/** The order lines the server proposes come first; none of them is chosen for the user. */
export function splitOrderLines(items: UnbilledReceiptItem[], candidateIds: readonly string[]) {
  const candidates = new Set(candidateIds)
  return {
    candidates: items.filter((item) => candidates.has(item.purchaseOrderItemId)),
    others: items.filter((item) => !candidates.has(item.purchaseOrderItemId)),
  }
}

/** Spreads the net amount over the quantity in our unit, with 4 decimals; a negative amount stays negative. */
function spreadNet({ net, quantity }: { net: number; quantity: number }): Partial<BillLine> {
  return {
    quantity: net < 0 ? -quantity : quantity,
    quantityText: undefined,
    unitCost: Math.round((Math.abs(net) * 10_000) / quantity) / 10_000,
    unitCostText: undefined,
  }
}

/** Line updates for a chosen order line; `spread` is set when the line gets another quantity. */
export function orderLineUpdates(
  item: UnbilledReceiptItem,
  spread?: { net: number; quantity: number },
): Partial<BillLine> {
  return {
    source: 'receipt',
    receiptId: item.purchaseOrderId,
    receiptNumber: item.purchaseOrderNumber,
    catalogItemId: item.catalogItemId,
    purchaseOrderItemId: item.purchaseOrderItemId,
    // An estimate is not a price of the order, so there is nothing to compare with.
    orderUnitCost: item.priceEstimated ? undefined : (item.lastUnitCost ?? undefined),
    // A line bills goods of an order or a car, never both.
    ...UNLINK_VEHICLE,
    assignmentOpen: false,
    ...(spread ? spreadNet(spread) : {}),
  }
}

/** "Without order" settles the line: nothing of an order is billed with it. `spread` as in `orderLineUpdates`. */
export function withoutOrderUpdates(spread?: { net: number; quantity: number }): Partial<BillLine> {
  return {
    source: 'manual',
    receiptId: undefined,
    receiptNumber: undefined,
    catalogItemId: undefined,
    purchaseOrderItemId: undefined,
    orderUnitCost: undefined,
    assignmentOpen: false,
    ...(spread ? spreadNet(spread) : {}),
  }
}
