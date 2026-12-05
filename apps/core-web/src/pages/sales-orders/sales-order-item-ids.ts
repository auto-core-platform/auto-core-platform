import type { SalesOrderItemForm } from './sales-order-form'

type SavedLine = { id: string }

/**
 * Copies the server ids of a saved order onto the form rows that were saved
 * (by position). Rows edited or removed while the save was in flight are skipped.
 * Returns the rows to write back, or null when nothing changes.
 */
export function attachSavedItemIds(
  saved: SalesOrderItemForm[],
  current: SalesOrderItemForm[],
  response: SavedLine[],
): SalesOrderItemForm[] | null {
  let changed = false
  const next = current.map((row, index) => {
    const snapshot = saved[index]
    const serverId = response[index]?.id
    if (
      !serverId ||
      !snapshot ||
      row.order_item_id === serverId ||
      row.order_item_id ||
      snapshot.order_item_id ||
      row.description !== snapshot.description ||
      row.catalog_item_id !== snapshot.catalog_item_id
    ) {
      return row
    }
    changed = true
    return { ...row, order_item_id: serverId }
  })
  return changed ? next : null
}
