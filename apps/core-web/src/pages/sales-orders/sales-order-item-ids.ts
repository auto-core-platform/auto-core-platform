import type { UseFormReturn } from 'react-hook-form'
import type { SalesOrderForm, SalesOrderItemForm, SalesOrderPayload } from './sales-order-form'

/** The API serialises decimals as strings. */
type SavedLine = { id: string; tax_rate?: number | string }

/** Text of a payload for "is this stored?": the same content compares equal, whatever the key order. */
export function payloadKey(payload: object): string {
  return JSON.stringify(payload, (_key, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
      : value,
  )
}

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

/**
 * After a save: gives the stored rows their server ids (later saves update instead of recreating) and
 * returns the key of what was actually sent, ids and rates merged by position. The payload is a copy taken before the request:
 * the form snapshot is live, so edits made while the request was in flight stay different from it and get saved.
 */
export function recordSavedLines(
  form: UseFormReturn<SalesOrderForm>,
  payload: SalesOrderPayload,
  savedItems: SavedLine[],
): string {
  const sentItems = payload.items.map((row, index) => {
    const rate = row.tax_rate ?? savedItems[index]?.tax_rate
    return {
      ...row,
      id: row.id ?? savedItems[index]?.id,
      tax_rate: rate === undefined ? undefined : Number(rate),
    }
  })
  const sentRows = payload.items.map(({ id, ...row }) => ({ ...row, order_item_id: id }))
  // One path per row: replacing the whole array would regenerate the row keys and remount the inputs.
  for (const { index, id } of attachSavedItemIds(sentRows, form.getValues('items'), savedItems)) {
    form.setValue(`items.${index}.order_item_id`, id, { shouldDirty: false })
  }
  // Show the rate the server applied (entity default) on lines that had none, so net/VAT/gross are known.
  sentRows.forEach((row, index) => {
    const rate = savedItems[index]?.tax_rate
    if (row.tax_rate === undefined && rate !== undefined && form.getValues(`items.${index}.tax_rate`) === undefined) {
      form.setValue(`items.${index}.tax_rate`, Number(rate), { shouldDirty: false })
    }
  })
  return payloadKey({ ...payload, items: sentItems })
}
