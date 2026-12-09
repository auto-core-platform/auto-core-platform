import { useCallback } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import type { InventoryItem } from '@/api/types'

const INVENTORY_LIST_PATH = '/inventory'

/** Origin of a ledger visit: the inventory list URL (search and filters included) the user came from. */
function inventoryListReturnState(location: { pathname: string; search: string }): { listReturnTo: string } {
  return { listReturnTo: `${location.pathname}${location.search}` }
}

/** Back target for the ledger: the remembered list URL, otherwise the bare list (e.g. on a direct visit). */
export function resolveInventoryListReturn(state: unknown): string {
  const candidate = (state as { listReturnTo?: unknown } | null)?.listReturnTo
  if (typeof candidate !== 'string') return INVENTORY_LIST_PATH
  const isListUrl = candidate === INVENTORY_LIST_PATH || candidate.startsWith(`${INVENTORY_LIST_PATH}?`)
  return isListUrl ? candidate : INVENTORY_LIST_PATH
}

/** Opens an item's ledger and remembers the current list URL for "Zurück zum Lager". */
export function useOpenInventoryLedger(): (item: InventoryItem) => void {
  const navigate = useNavigate()
  const location = useLocation()
  return useCallback(
    (item) =>
      navigate(`/inventory/${item.id}/ledger?sku=${encodeURIComponent(item.sku)}`, {
        state: { item, ...inventoryListReturnState(location) },
      }),
    [navigate, location],
  )
}
