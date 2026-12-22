import type { AcceptReturnStockTransferPayload, StockTransfer } from '@/api/stock-transfers'
import { returningQty } from './stock-transfer-progress'

export type ReturnDisposition = AcceptReturnStockTransferPayload['lines'][number]['disposition']

/** What the user changed for one line; everything left out falls back to the default. */
export type AcceptDraft = { qty?: string; disposition?: ReturnDisposition; locationId?: string }

export type AcceptRow = {
  line: StockTransfer['lines'][number]
  qty: string
  disposition: ReturnDisposition
  locationId: string
  problem: 'qty' | 'bin' | null
}

function qtyProblem(qty: string, max: number) {
  const value = Number(qty)
  return value > 0 && value <= max ? null : ('qty' as const)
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
      const qty = draft.qty ?? String(returningQty(line))
      const disposition = damaged ? 'BLOCKED' : (draft.disposition ?? 'RESTOCK')
      const locationId = draft.locationId ?? defaultBin(line, binIds)
      const binMissing = disposition === 'RESTOCK' && !locationId
      const problem = qtyProblem(qty, returningQty(line)) ?? (binMissing ? 'bin' : null)
      return { line, qty, disposition, locationId, problem }
    })
}

export function toAcceptLines(rows: AcceptRow[]): AcceptReturnStockTransferPayload['lines'] {
  return rows.map(({ line, qty, disposition, locationId }) => ({
    id: line.id,
    acceptQty: Number(qty),
    disposition,
    ...(disposition === 'RESTOCK' ? { locationId } : {}),
  }))
}
