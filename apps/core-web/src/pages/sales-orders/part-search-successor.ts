import type { InventoryItem } from '@/api/types'

export const oldPartValue = (id: string) => `old-${id}`

/** A superseded part stays selectable as itself while some of it is in stock. */
export function oldPartSelectable(hit: InventoryItem): boolean {
  return Boolean(hit.successor_item) && hit.quantity_available > 0
}

/** Entry values of the hits in the order they are listed, for keyboard marking. */
export function partSearchValues(hits: InventoryItem[]): string[] {
  return hits.flatMap((hit) => (oldPartSelectable(hit) ? [hit.id, oldPartValue(hit.id)] : [hit.id]))
}
