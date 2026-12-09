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

/** Positions whose requested quantity exceeds what the source site has available. */
export function findApprovalShortfalls(transfer: StockTransfer): ApprovalShortfall[] {
  if (transfer.status !== 'REQUESTED') return []
  return transfer.lines.flatMap((line) => {
    if (line.availableQty == null) return []
    const requested = Number(line.requestedQty)
    const available = Number(line.availableQty)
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
