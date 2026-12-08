import type { Invoice } from '@/api/types'
import type { CreditNoteResponseDto } from '@/api/useCreditNotes'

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

/** Ledger deep link that opens the receive dialog with the quantity prefilled. */
export function buildStockReturnPath(line: Pick<StockReturnLine, 'itemId' | 'quantity'>): string {
  return `/inventory/${encodeURIComponent(line.itemId)}/ledger?receive=1&quantity=${encodeURIComponent(line.quantity)}`
}
