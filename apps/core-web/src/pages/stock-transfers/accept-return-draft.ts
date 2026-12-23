import type { AcceptReturnStockTransferPayload, StockTransfer } from '@/api/stock-transfers'
import { formatQuantityInput } from '@/lib/format'
import { parseGermanQuantity } from '@/lib/german-quantity'
import { bookingQtyIssue } from './stock-transfer-detail-logic'
import { returningQty } from './stock-transfer-progress'

export type ReturnDisposition = AcceptReturnStockTransferPayload['lines'][number]['disposition']

/** What the user changed for one line; everything left out falls back to the default. */
export type AcceptDraft = {
  qty?: string
  disposition?: ReturnDisposition
  locationId?: string
  /** The part has not arrived yet: the line stays on the way back. */
  skipped?: boolean
}

export type AcceptRow = {
  line: StockTransfer['lines'][number]
  qty: string
  disposition: ReturnDisposition
  locationId: string
  skipped: boolean
  problem: 'qty' | 'bin' | null
}

function qtyProblem(qty: string, max: number, unit: string | null | undefined) {
  const value = parseGermanQuantity(qty)
  return value > 0 && value <= max && bookingQtyIssue(qty, unit) === null ? null : ('qty' as const)
}

/** The old source bin is offered only while it is still an active bin of the site. */
function defaultBin(line: StockTransfer['lines'][number], binIds: ReadonlySet<string>) {
  return line.sourceLocationId && binIds.has(line.sourceLocationId) ? line.sourceLocationId : ''
}

/** One row per line with a return on its way; transport damage can only be blocked. */
export function buildAcceptRows(
  transfer: StockTransfer,
  drafts: Record<string, AcceptDraft>,
  binIds: ReadonlySet<string>,
): AcceptRow[] {
  const damaged = transfer.returnReason === 'TRANSPORT_DAMAGE'
  return transfer.lines
    .filter((line) => returningQty(line) > 0)
    .map((line) => {
      const draft = drafts[line.id] ?? {}
      const qty = draft.qty ?? formatQuantityInput(returningQty(line))
      const disposition = damaged ? 'BLOCKED' : (draft.disposition ?? 'RESTOCK')
      const locationId = draft.locationId ?? defaultBin(line, binIds)
      const binMissing = disposition === 'RESTOCK' && !locationId
      const skipped = draft.skipped ?? false
      const problem = skipped ? null : (qtyProblem(qty, returningQty(line), line.unit) ?? (binMissing ? 'bin' : null))
      return { line, qty, disposition, locationId, skipped, problem }
    })
}

/** What still blocks the confirmation; at least one line must have arrived. */
export function acceptProblem(rows: AcceptRow[]): 'qty' | 'bin' | 'none' | null {
  if (rows.every((row) => row.skipped)) return 'none'
  return rows.find((row) => row.problem)?.problem ?? null
}

export function toAcceptLines(rows: AcceptRow[]): AcceptReturnStockTransferPayload['lines'] {
  return rows.filter((row) => !row.skipped).map(({ line, qty, disposition, locationId }) => ({
    id: line.id,
    acceptQty: parseGermanQuantity(qty),
    disposition,
    ...(disposition === 'RESTOCK' ? { locationId } : {}),
  }))
}
