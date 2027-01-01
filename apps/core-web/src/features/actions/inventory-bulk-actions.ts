import type { TFunction } from 'i18next'
import { ArrowDownToLine, ArrowRightLeft, Percent } from 'lucide-react'

import type { InventoryItem } from '@/api/types'
import { canEditInventoryItems, canMoveStock } from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

/** One request pair (read, then edit) per part: a larger selection would be slow and hard to report on. */
export const MAX_BULK_INVENTORY_ITEMS = 100

/** Mirrors the largest request of POST /api/inventory/stock-levels/bulk. */
export const MAX_BULK_STOCK_LEVEL_ITEMS = 500

export type InventoryBulkRunContext = {
  openPriceDialog: () => void
  openStockLevelDialog: () => void
  openMoveDialog: () => void
}

/** Bulk actions are registry actions whose record is the selected rows; buttons and Cmd+K run the same definition. */
export function createInventoryBulkActions(
  t: TFunction<'inventory'>,
): EntityActionDefinition<InventoryItem[], InventoryBulkRunContext>[] {
  return [
    {
      id: ENTITY_ACTION_IDS.inventoryItemBulkAdjustPrice,
      kind: 'dialog',
      label: t('bulk.adjustPrice.action'),
      icon: Percent,
      isAllowed: canEditInventoryItems,
      isEnabled: (items) => items.length > 0 && items.length <= MAX_BULK_INVENTORY_ITEMS,
      run: (_items, { openPriceDialog }) => openPriceDialog(),
    },
    {
      id: ENTITY_ACTION_IDS.inventoryItemBulkStockLevel,
      kind: 'dialog',
      label: t('bulk.stockLevel.action'),
      icon: ArrowDownToLine,
      isAllowed: canEditInventoryItems,
      isEnabled: (items) => items.length > 0 && items.length <= MAX_BULK_STOCK_LEVEL_ITEMS,
      run: (_items, { openStockLevelDialog }) => openStockLevelDialog(),
    },
    {
      id: ENTITY_ACTION_IDS.inventoryItemMove,
      kind: 'dialog',
      label: t('moveStock.action'),
      icon: ArrowRightLeft,
      isAllowed: canMoveStock,
      // Stock moves are per article: exactly one selected row.
      isEnabled: (items) => items.length === 1,
      run: (_items, { openMoveDialog }) => openMoveDialog(),
    },
  ]
}
