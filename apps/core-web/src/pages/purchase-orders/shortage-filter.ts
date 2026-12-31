import type { PartsShortage } from '@/api/types'
import { compactSearchText } from '@/lib/search-normalize'

/** What the page shows: the parts of one order (null: of all orders) that match the search. */
export type PartsDemandScope = { orderId: string | null; search: string }

/** Every word of the search must be in one of the fields; separators do not count, so "W7741UA" finds "W-7741UA" (AUT-4406). */
export function matchesPartsDemandSearch(fields: readonly (string | null | undefined)[], query: string): boolean {
  const texts = fields.filter((field) => field != null).map((field) => ({ plain: field.toLowerCase(), compact: compactSearchText(field) }))
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return words.every((word) => {
    const compactWord = compactSearchText(word)
    return texts.some((text) => text.plain.includes(word) || (compactWord !== '' && text.compact.includes(compactWord)))
  })
}

export function visibleShortages(shortages: PartsShortage[], { orderId, search }: PartsDemandScope): PartsShortage[] {
  return shortages.filter(
    (shortage) =>
      (orderId === null || shortage.workshopOrderId === orderId) &&
      matchesPartsDemandSearch([shortage.workshopOrderNumber, shortage.customerName, shortage.plate, shortage.itemNo, shortage.description], search),
  )
}

/** Text key for a queue without a visible line: nothing matches, the order lacks no part, or there is no demand at all. */
export function emptyDemandText(shortages: PartsShortage[], { orderId }: PartsDemandScope) {
  if (visibleShortages(shortages, { orderId, search: '' }).length > 0) return 'shortages.filter.noMatch' as const
  return orderId === null ? ('shortages.empty' as const) : ('shortages.filter.orderEmpty' as const)
}
