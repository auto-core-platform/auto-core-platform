import * as React from 'react'
import type { QueryClient } from '@tanstack/react-query'
import type { NavigateFunction } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { inventoryItemDetailQueryOptions } from '@/api/inventory'
import type { InventoryItem } from '@/api/types'
import type { DataTableRowContextAction } from '@/components/data-table/data-table-context-menu'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { canMoveStock, canOpenBackOfficeDetail } from '@/features/actions/action-role-predicates'
import type { Access } from '@/access/access'
import { scheduleDetailPrefetch } from '@/lib/intent-prefetch'
import { MoveInventoryStockDialog } from './MoveInventoryStockDialog'

type Deps = { navigate: NavigateFunction; queryClient: QueryClient; access: Access }

/** Row behaviour of the parts list (open, prefetch) plus per-row "Umlagern" in the row menu, and the move dialog. */
export function useInventoryRowMove({ navigate, queryClient, access }: Deps) {
  const { t } = useTranslation('inventory')
  const [item, setItem] = React.useState<InventoryItem | null>(null)
  const canMove = canMoveStock(access)

  const getRowAccessibleName = (row: InventoryItem) => `${row.sku} ${row.name}`
  const getRowContextActions = (row: InventoryItem): DataTableRowContextAction<InventoryItem>[] =>
    canMove ? [{ id: ENTITY_ACTION_IDS.inventoryItemMove, label: t('moveStock.action'), onClick: () => setItem(row) }] : []

  const dialog = item ? (
    <MoveInventoryStockDialog
      key={item.id}
      item={item}
      open
      onOpenChange={(open) => {
        if (!open) setItem(null)
      }}
      onDone={() => setItem(null)}
    />
  ) : null

  const rowBehaviour = {
    onRowClick: (row: InventoryItem) =>
      navigate(`/inventory/${row.id}/ledger?sku=${encodeURIComponent(row.sku)}`, { state: { item: row } }),
    onRowPrefetch: (row: InventoryItem) => {
      if (!canOpenBackOfficeDetail(access)) return
      scheduleDetailPrefetch(queryClient, inventoryItemDetailQueryOptions(row.id))
    },
    getRowAccessibleName,
    getRowContextActions,
  }

  return { rowBehaviour, dialog }
}
