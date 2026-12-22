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
 * What shipping can actually take: it may split a line over the bins, so the site total counts. A line with its
 * own source bin needs stock in that bin, which is always part of the split.
 */
export function shippableQty(line: TransferLine): number {
  const bins = line.availableByBin ?? []
  if (line.sourceLocationId && !bins.some((bin) => bin.locationId === line.sourceLocationId)) return 0
  return bins.reduce((sum, bin) => sum + Math.round(Number(bin.qty) * 1000), 0) / 1000
}

/** Positions whose quantity to approve (typed, else requested) exceeds what can be shipped. */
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
