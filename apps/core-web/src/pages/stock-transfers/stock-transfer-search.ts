import type { StockTransfer } from '@/api/stock-transfers'
import { formatStatusLabel } from '@/lib/i18n/enum-labels'

/** Case-insensitive contains-match over number, sites, raw and translated status and the part numbers of the lines. */
export function stockTransferMatchesSearch(transfer: StockTransfer, search: string): boolean {
  const needle = search.trim().toLowerCase()
  if (!needle) return true
  const haystack = [
    transfer.transferNumber,
    transfer.fromSiteName,
    transfer.toSiteName,
    transfer.status,
    transfer.status ? formatStatusLabel(transfer.status) : null,
    ...(transfer.lines ?? []).map((line) => line.sku),
  ]
  return haystack.some((value) => Boolean(value) && String(value).toLowerCase().includes(needle))
}
