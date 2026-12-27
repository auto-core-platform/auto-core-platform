import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { Button } from '@/components/ui/button'
import { canEditInventoryItems } from '@/features/actions/action-role-predicates'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useActionAccess } from '@/features/actions/use-action-access'
import { InventoryLifecycleDialog } from './InventoryLifecycleDialog'

/** The number is taken: open that part, or reactivate it when it is deactivated (AUT-3143). */
export function SkuExistsHint({
  duplicate,
  onDone,
}: {
  duplicate: { sku: string; itemId: string; inactive: boolean }
  /** Closes the create dialog. */
  onDone: () => void
}) {
  const { t } = useTranslation('inventory')
  const [reactivating, setReactivating] = useState(false)
  const canReactivate = canEditInventoryItems(useActionAccess()) && duplicate.inactive

  return (
    <>
      <p id="sku-exists" role="alert" className="text-sm text-destructive">
        {t(duplicate.inactive ? 'lifecycle.skuInactive' : 'addItemDialog.skuExists', { sku: duplicate.sku })}{' '}
        <Link
          className="inline-flex min-h-11 items-center font-medium underline"
          to={`/inventory/${duplicate.itemId}/ledger?sku=${encodeURIComponent(duplicate.sku)}`}
          onClick={onDone}
        >
          {t('addItemDialog.skuExistsOpen')}
        </Link>
      </p>
      {canReactivate ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11 w-fit"
          data-action-id={ENTITY_ACTION_IDS.inventoryItemReactivate}
          onClick={() => setReactivating(true)}
        >
          {t('lifecycle.reactivate')}
        </Button>
      ) : null}
      {reactivating ? (
        <InventoryLifecycleDialog
          item={{ id: duplicate.itemId, sku: duplicate.sku }}
          change="reactivate"
          onClose={() => setReactivating(false)}
          onDone={onDone}
        />
      ) : null}
    </>
  )
}
