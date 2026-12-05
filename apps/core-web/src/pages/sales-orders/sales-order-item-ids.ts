import type { SalesOrderItemForm } from './sales-order-form'

type SavedLine = { id: string }

/**
 * Matches the server ids of a saved order to the form rows that were saved (by position).
 * Rows edited or removed while the save was in flight are skipped. Returns the row index and
 * id to write, one path per row, so the field array keeps its row keys (and input focus).
 */
export function attachSavedItemIds(
  saved: SalesOrderItemForm[],
  current: SalesOrderItemForm[],
  response: SavedLine[],
): Array<{ index: number; id: string }> {
  const matches: Array<{ index: number; id: string }> = []
  current.forEach((row, index) => {
    const snapshot = saved[index]
    const serverId = response[index]?.id
    if (
      !serverId ||
      !snapshot ||
      row.order_item_id ||
      snapshot.order_item_id ||
      row.description !== snapshot.description ||
      row.catalog_item_id !== snapshot.catalog_item_id
    ) {
      return
    }
    matches.push({ index, id: serverId })
  })
  return matches
}
