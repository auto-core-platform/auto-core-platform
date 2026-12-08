const INVENTORY_LIST_PATH = '/inventory'

/** Origin of a ledger visit: the inventory list URL (search and filters included) the user came from. */
export function inventoryListReturnState(location: { pathname: string; search: string }): { listReturnTo: string } {
  return { listReturnTo: `${location.pathname}${location.search}` }
}

/** Back target for the ledger: the remembered list URL, otherwise the bare list (e.g. on a direct visit). */
export function resolveInventoryListReturn(state: unknown): string {
  const candidate = (state as { listReturnTo?: unknown } | null)?.listReturnTo
  if (typeof candidate !== 'string') return INVENTORY_LIST_PATH
  const isListUrl = candidate === INVENTORY_LIST_PATH || candidate.startsWith(`${INVENTORY_LIST_PATH}?`)
  return isListUrl ? candidate : INVENTORY_LIST_PATH
}
