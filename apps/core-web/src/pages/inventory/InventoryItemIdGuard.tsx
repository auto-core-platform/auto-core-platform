import { Outlet, useParams } from 'react-router-dom'
import { InventoryItemNotFound } from './InventoryItemNotFound'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Renders the article routes only for a UUID `:itemId`; anything else never reaches the API (it answers 400). */
export function InventoryItemIdGuard() {
  const { itemId = '' } = useParams<{ itemId: string }>()
  return UUID_PATTERN.test(itemId) ? <Outlet /> : <InventoryItemNotFound />
}
