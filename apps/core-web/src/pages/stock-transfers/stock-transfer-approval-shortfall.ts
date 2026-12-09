import type { StockTransfer } from '@/api/stock-transfers'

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

/** Positions whose requested quantity exceeds what the source site has available. */
export function findApprovalShortfalls(transfer: StockTransfer): ApprovalShortfall[] {
  if (transfer.status !== 'REQUESTED') return []
  return transfer.lines.flatMap((line) => {
    if (line.availableQty == null) return []
    const requested = Number(line.requestedQty)
    const available = shippableQty(line)
    return available < requested ? [{ line, requested, available }] : []
  })
}

/** "Approve what is available": short positions get the available quantity, the rest the requested one. */
export function buildPartialApprovalLines(transfer: StockTransfer, shortfalls: ApprovalShortfall[]) {
  const availableById = new Map(shortfalls.map((entry) => [entry.line.id, entry.available]))
  return transfer.lines.map((line) => ({
    id: line.id,
    approvedQty: availableById.get(line.id) ?? Number(line.requestedQty),
  }))
}
