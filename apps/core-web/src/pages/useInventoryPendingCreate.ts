import { useCallback, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { inventoryItemDetailQueryOptions, useCreateInventoryItem, type CreateInventoryItemInput } from '@/api/inventory'
import { describeAddItemFieldErrors, type AddItemDraft } from '@/components/add-item-form'
import { eanConflictOf } from '@/components/inventory/item-numbers'
import type { InventoryItem } from '@/api/types'
import { getErrorCode, getErrorMessage } from '@/lib/error-utils'
import { describePendingCreateError, useListPendingCreate } from '@/features/interaction/use-list-pending-create'

/** Presentation-only placeholder: the entered name, no article number, price or actions. */
function buildPendingItem(localId: string, payload: CreateInventoryItemInput): InventoryItem {
  return {
    id: localId,
    sku: '',
    name: payload.name,
    brand: '',
    price: Number.NaN,
    status: 'IN_STOCK',
    quantity_available: 0,
    unit: payload.unit ?? 'pcs',
    warehouse_location: '',
    revision: 0,
  }
}

/** The parts list create: a pending row until the server answers (ADR-0036 R1). */
export function useInventoryPendingCreate(
  serverRows: InventoryItem[],
  dataUpdatedAt: number,
  /** Reloads page one of the cursor list (its `staleTime: 'static'` never refetches after the create). */
  refreshList: () => Promise<void>,
  /** Identifies the list query (search, location, sort): the pinned new row is dropped when it changes. */
  resetKey?: string,
) {
  const { t } = useTranslation('inventory')
  const navigate = useNavigate()
  const createItem = useCreateInventoryItem()
  const queryClient = useQueryClient()
  /** The created item as a real row, so it stays visible and clickable wherever the sort puts it. */
  const loadCreated = useCallback(
    (id: string): Promise<InventoryItem> => queryClient.fetchQuery(inventoryItemDetailQueryOptions(id)),
    [queryClient],
  )
  const [draft, setDraft] = useState<AddItemDraft | null>(null)
  const pending = useListPendingCreate<CreateInventoryItemInput, InventoryItem>({
    create: createItem.mutateAsync,
    buildRow: buildPendingItem,
    serverRows,
    dataUpdatedAt,
    loadCreated,
    resetKey,
    describeError: (error) =>
      ['INVENTORY_ITEM_SKU_EXISTS', 'INVENTORY_ITEM_SKU_SIMILAR', 'INVENTORY_ITEM_EAN_EXISTS'].includes(getErrorCode(error) ?? '')
        ? getErrorMessage(error)
        : describePendingCreateError(error, {
          unconfirmed: t('addItemDialog.createUnconfirmed'),
          failed: t('addItemDialog.createFailed'),
        }),
    onCreated: (created, payload) => {
      toast.success(t('addItemDialog.created'), {
        action: {
          label: t('addItemDialog.open'),
          onClick: () => navigate(`/inventory/${created.id}/ledger?sku=${encodeURIComponent(payload.sku)}`),
        },
      })
      void refreshList().catch(() => undefined)
    },
  })
  /** Reopens the dialog for a failed row with its entries and the refused fields marked. */
  const edit = useCallback(
    (localId: string) => {
      const reopened = pending.reopen(localId)
      if (!reopened) return
      const { payload, error } = reopened
      setDraft({ payload, errors: describeAddItemFieldErrors(error), eanConflict: eanConflictOf(error) })
    },
    [pending],
  )
  const clearDraft = useCallback(() => setDraft(null), [])
  return { ...pending, edit, draft, clearDraft }
}
