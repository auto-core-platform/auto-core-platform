/** Wraps ledger rows in the cursor page envelope of `GET /api/inventory/:id/history`. */
export function inventoryHistoryPage(data: unknown[], nextCursor: string | null = null, limit = 20) {
  return { data, meta: { nextCursor, hasNextPage: nextCursor !== null, limit } }
}
