import type { StockTransfer } from '@/api/stock-transfers'
import { formatQuantityInput } from '@/lib/format'
import { parseGermanQuantity } from '@/lib/german-quantity'

type TransferLine = StockTransfer['lines'][number]

export interface ApprovalShortfall {
  line: TransferLine
  requested: number
  available: number
}

/** True when the API sent the source-site stock for this position. */
export function hasAvailability(line: TransferLine): boolean {
  return line.availableQty != null
}

/**
 * What one bin can actually ship: shipping takes a line from a single bin, so the line's own source bin counts
 * when it has one, otherwise the fullest bin. The site total can be higher than this.
 */
export function shippableQty(line: TransferLine): number {
  const bins = line.availableByBin ?? []
  if (line.sourceLocationId) {
    return Number(bins.find((bin) => bin.locationId === line.sourceLocationId)?.qty ?? 0)
  }
  return bins.reduce((max, bin) => Math.max(max, Number(bin.qty)), 0)
}

/** Positions whose quantity to approve (typed, else requested) exceeds what one bin can ship. */
export function findApprovalShortfalls(
  transfer: StockTransfer,
  approveQtyByLine: Record<string, string> = {},
): ApprovalShortfall[] {
  if (transfer.status !== 'REQUESTED') return []
  return transfer.lines.flatMap((line) => {
    if (line.availableQty == null) return []
    const typed = approveQtyByLine[line.id]
    const requested = typed === undefined ? Number(line.requestedQty) : parseGermanQuantity(typed)
    const available = shippableQty(line)
    return Number.isFinite(requested) && available < requested ? [{ line, requested, available }] : []
  })
}

/** "Approve what is available": quantity overrides per short position, for the approve action to merge in. */
export function buildPartialApprovalQty(shortfalls: ApprovalShortfall[]): Record<string, string> {
  return Object.fromEntries(shortfalls.map((entry) => [entry.line.id, formatQuantityInput(entry.available)]))
}
