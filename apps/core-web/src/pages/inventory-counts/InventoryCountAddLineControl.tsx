import { createContext, useContext, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { useInventoryItem } from '@/api/inventory'
import type { InventoryCount } from '@/api/inventory-counts'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createInventoryCountAddLineAction, type InventoryCountAddLineContext } from '@/features/actions/inventory-count-actions'
import { usePublishMountedRecordActions } from '@/features/actions/use-current-record-actions'
import { capListedItems } from './inventory-count-logic'
import { InventoryCountAddLineDialog, type PickedItem } from './InventoryCountAddLineDialog'

const OpenWithItem = createContext<(item: PickedItem | null) => void>(() => undefined)

export function useOpenAddLineWithItem(): (item: PickedItem | null) => void {
  return useContext(OpenWithItem)
}

/** Owns the add-line dialog and its Cmd+K entry; the button and the item-list note below open it (optionally with an item). */
export function InventoryCountAddLineProvider({ count, children }: { count: InventoryCount; children: ReactNode }) {
  const { t } = useTranslation('inventory')
  const access = useAccess()
  const [state, setState] = useState<{ open: boolean; item: PickedItem | null; openCount: number }>({ open: false, item: null, openCount: 0 })
  const action = useMemo(() => createInventoryCountAddLineAction(t), [t])
  const context = useMemo<InventoryCountAddLineContext>(() => ({ openAddLine: () => setState((current) => ({ open: true, item: null, openCount: current.openCount + 1 })) }), [])
  const definitions = useMemo(() => [action], [action])
  const records = useMemo(() => [count], [count])
  usePublishMountedRecordActions('inventory_count', records, definitions, context, access, count.countNumber)
  const openWith = useMemo(() => (item: PickedItem | null) => setState((current) => ({ open: true, item, openCount: current.openCount + 1 })), [])
  return (
    <OpenWithItem.Provider value={openWith}>
      {children}
      <InventoryCountAddLineDialog
        key={state.openCount}
        countId={count.id}
        open={state.open}
        initialItem={state.item}
        onOpenChange={(open) => setState((current) => ({ ...current, open }))}
      />
    </OpenWithItem.Provider>
  )
}

/** "Position hinzufügen" button of the lines card header. */
export function InventoryCountAddLineButton({ count }: { count: InventoryCount }) {
  const access = useAccess()
  const { t } = useTranslation('inventory')
  const openWith = useContext(OpenWithItem)
  const action = useMemo(() => createInventoryCountAddLineAction(t), [t])
  const context = useMemo<InventoryCountAddLineContext>(() => ({ openAddLine: () => openWith(null) }), [openWith])
  return <RegistryActionButton action={action} record={count} runContext={context} access={access} variant="outline" showIcon={false} className="min-h-11" />
}

function UncoveredItem({ itemId }: { itemId: string }) {
  const { t } = useTranslation('inventory')
  const openWith = useContext(OpenWithItem)
  const { data: item, isError } = useInventoryItem(itemId)
  if (!item) return <li className="px-3 py-2 text-sm text-muted-foreground">{isError ? t('shared.emDash') : t('shared.loading')}</li>
  return (
    <li>
      <button
        type="button"
        className="flex min-h-11 w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-muted/50"
        onClick={() => openWith({ id: item.id, sku: item.sku, name: item.name })}
      >
        <span className="font-medium">{item.sku}</span>
        <span className="truncate text-muted-foreground">{item.name}</span>
      </button>
    </li>
  )
}

/** Item-list items without a line: named one by one, each opens the add dialog with the item filled in. */
export function InventoryCountItemsWithoutStock({ itemIds }: { itemIds: string[] }) {
  const { t } = useTranslation('inventory')
  if (itemIds.length === 0) return null
  const { shown, more } = capListedItems(itemIds)
  return (
    <div className="space-y-1 rounded-md border border-border bg-muted/40 p-3 text-sm" role="status" data-testid="inventory-count-items-without-stock">
      <p>{t('inventoryCounts.detail.itemsWithoutStock', { count: itemIds.length })}</p>
      <ul className="divide-y divide-border">
        {shown.map((id) => (
          <UncoveredItem key={id} itemId={id} />
        ))}
      </ul>
      {more > 0 ? (
        <p className="text-muted-foreground" data-testid="inventory-count-items-without-stock-more">
          {t('inventoryCounts.detail.itemsWithoutStockMore', { count: more })}
        </p>
      ) : null}
    </div>
  )
}
