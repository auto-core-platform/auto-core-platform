import * as React from 'react'
import { useTranslation } from 'react-i18next'

import type { InventoryLifecycleChange } from '@/api/inventory-lifecycle'
import type { InventoryItem } from '@/api/types'
import type { Access } from '@/access/access'
import type { DataTableRowContextAction } from '@/components/data-table/data-table-context-menu'
import { canEditInventoryItems } from '@/features/actions/action-role-predicates'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { InventoryLifecycleDialog } from './InventoryLifecycleDialog'

const ACTION_IDS = {
  deactivate: ENTITY_ACTION_IDS.inventoryItemDeactivate,
  reactivate: ENTITY_ACTION_IDS.inventoryItemReactivate,
  delete: ENTITY_ACTION_IDS.inventoryItemDelete,
} as const

/** "Stilllegen" / "Aktivieren" and "Löschen" in the row menu of the parts list, with their dialog. */
export function useInventoryRowLifecycle(access: Access) {
  const { t } = useTranslation('inventory')
  const [target, setTarget] = React.useState<{ item: InventoryItem; change: InventoryLifecycleChange } | null>(null)
  const allowed = canEditInventoryItems(access)

  const rowActions = (row: InventoryItem): DataTableRowContextAction<InventoryItem>[] => {
    if (!allowed) return []
    const changes: InventoryLifecycleChange[] = [row.inactive ? 'reactivate' : 'deactivate', 'delete']
    return changes.map((change) => ({
      id: ACTION_IDS[change],
      label: t(`lifecycle.${change}`),
      destructive: change === 'delete',
      onClick: () => setTarget({ item: row, change }),
    }))
  }

  const dialog = target ? (
    <InventoryLifecycleDialog item={target.item} change={target.change} onClose={() => setTarget(null)} />
  ) : null

  return { rowActions, dialog }
}
