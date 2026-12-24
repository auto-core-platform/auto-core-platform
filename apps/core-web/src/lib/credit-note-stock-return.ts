import type { Invoice } from '@/api/types'
import type { CreditNoteResponseDto, CreditNoteStockReturnsResponseDto } from '@/api/useCreditNotes'

export type StockReturnLine = {
  itemId: string
  description: string
  quantity: string
}

/** Credited lines that are bound to a catalog (stock) item, summed per item. Labour/goodwill lines have none. */
export function getStockReturnLines(
  creditNote: Pick<CreditNoteResponseDto, 'items'>,
  invoice: Pick<Invoice, 'items'> | undefined,
): StockReturnLine[] {
  const byItem = new Map<string, { description: string; quantity: number }>()
  for (const credited of creditNote.items) {
    const line = invoice?.items.find((item) => item.id === credited.originalInvoiceItemId)
    const itemId = line?.catalog_item_id
    const quantity = Number(credited.quantity)
    if (!line || !itemId || !(quantity > 0)) continue
    const entry = byItem.get(itemId) ?? { description: line.description, quantity: 0 }
    entry.quantity += quantity
    byItem.set(itemId, entry)
  }
  return [...byItem].map(([itemId, { description, quantity }]) => ({
    itemId,
    description,
    quantity: String(Number(quantity.toFixed(3))),
  }))
}

export type StockReturnProgress = {
  /** Booked quantity, null while nothing is back. */
  booked: string | null
  remaining: string
  lastBookedAt: string | null
}

/** Server state of one hint line; undefined until it is known, so nothing can be booked blind. */
export function getStockReturnProgress(
  line: Pick<StockReturnLine, 'itemId'>,
  status: CreditNoteStockReturnsResponseDto | undefined,
): StockReturnProgress | undefined {
  const entry = status?.lines.find((candidate) => candidate.itemId === line.itemId)
  if (!entry) return undefined
  return {
    booked: Number(entry.bookedQuantity) > 0 ? entry.bookedQuantity : null,
    remaining: entry.remainingQuantity,
    lastBookedAt: entry.lastBookedAt,
  }
}

/** Ledger deep link that opens the receive dialog for this credit note with the open quantity prefilled. */
export function buildStockReturnPath(line: Pick<StockReturnLine, 'itemId' | 'quantity'>, creditNoteId: string): string {
  const query = new URLSearchParams({ receive: '1', quantity: line.quantity, creditNote: creditNoteId })
  return `/inventory/${encodeURIComponent(line.itemId)}/ledger?${query.toString()}`
}
