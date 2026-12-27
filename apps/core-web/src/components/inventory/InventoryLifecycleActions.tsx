import * as React from 'react'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import type { InventoryLifecycleChange } from '@/api/inventory-lifecycle'
import { Button } from '@/components/ui/button'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { publishSelectionPaletteSection } from '@/features/actions/selection-palette-store'
import { InventoryLifecycleDialog } from './InventoryLifecycleDialog'

/** Deactivate / reactivate and delete on the article page, also offered in Strg+K. */
export function InventoryLifecycleActions({
  item,
  listPath,
}: {
  item: { id: string; sku: string; inactive?: boolean }
  /** Where to go once the part is deleted. */
  listPath: string
}) {
  const { t } = useTranslation('inventory')
  const navigate = useNavigate()
  const [change, setChange] = React.useState<InventoryLifecycleChange | null>(null)
  const toggle = item.inactive ? 'reactivate' : 'deactivate'
  const toggleId = item.inactive ? ENTITY_ACTION_IDS.inventoryItemReactivate : ENTITY_ACTION_IDS.inventoryItemDeactivate
  useActionParamOpen(toggleId, () => setChange(toggle))
  useActionParamOpen(ENTITY_ACTION_IDS.inventoryItemDelete, () => setChange('delete'))

  return (
    <div className="flex flex-wrap justify-end gap-2">
      <Button
        variant="outline"
        size="sm"
        className="max-sm:min-h-11"
        data-action-id={toggleId}
        onClick={() => setChange(toggle)}
      >
        {t(`lifecycle.${toggle}`)}
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="text-destructive max-sm:min-h-11"
        data-action-id={ENTITY_ACTION_IDS.inventoryItemDelete}
        onClick={() => setChange('delete')}
      >
        {t('lifecycle.delete')}
      </Button>
      <LifecyclePaletteEntries toggle={toggle} toggleId={toggleId} onSelect={setChange} />
      {change ? (
        <InventoryLifecycleDialog
          item={item}
          change={change}
          onClose={() => setChange(null)}
          onDone={change === 'delete' ? () => navigate(listPath, { replace: true }) : undefined}
        />
      ) : null}
    </div>
  )
}

function LifecyclePaletteEntries({
  toggle,
  toggleId,
  onSelect,
}: {
  toggle: InventoryLifecycleChange
  toggleId: string
  onSelect: (change: InventoryLifecycleChange) => void
}) {
  const { t } = useTranslation('inventory')
  useEffect(() => {
    publishSelectionPaletteSection(
      {
        heading: t('lifecycle.heading'),
        items: [
          { id: toggleId, label: t(`lifecycle.${toggle}`), description: t(`lifecycle.${toggle}Text`), onSelect: () => onSelect(toggle) },
          { id: ENTITY_ACTION_IDS.inventoryItemDelete, label: t('lifecycle.delete'), description: t('lifecycle.deleteText'), onSelect: () => onSelect('delete') },
        ],
      },
      'lifecycle',
    )
    return () => publishSelectionPaletteSection(null, 'lifecycle')
  }, [toggle, toggleId, onSelect, t])
  return null
}
