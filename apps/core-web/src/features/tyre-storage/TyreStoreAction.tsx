import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { ROW_ACTION } from '@/components/document/DocumentRows'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createTyreStoreAction } from '@/features/actions/tyre-set-row-actions'
import { canCreateTyreSet } from '@/features/actions/action-role-predicates'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { TyreSetEinlagernFlow } from './TyreSetEinlagernFlow'
import type { SwapOrder } from './use-tyre-swap'

type Props = { order: SwapOrder; hasStoredSet: boolean }

/**
 * "Räder einlagern" of an open work order without a stored set (with one the row offers Räderwechsel).
 * `?action=tyreSet.storeForOrder` (Cmd+K) opens the dialog in both cases.
 */
function TyreStoreActionForOrder({ order, hasStoredSet }: Props) {
  const { t } = useTranslation('inventory')
  const access = useAccess()
  const [open, setOpen] = useState(false)
  const storable = Boolean(order.storable)
  const openStore = useCallback(() => {
    if (storable && canCreateTyreSet(access)) setOpen(true)
  }, [storable, access])
  useActionParamOpen(ENTITY_ACTION_IDS.tyreSetStoreForOrder, openStore)
  return (
    <>
      {hasStoredSet ? null : (
        <RegistryActionButton
          className={ROW_ACTION}
          size="sm"
          action={createTyreStoreAction(t)}
          record={{ orderId: order.id, storable }}
          runContext={{ navigate: () => undefined, page: { openStore } }}
          access={access}
          showIcon={false}
        />
      )}
      <TyreSetEinlagernFlow open={open} onOpenChange={setOpen} customerId={order.customerId} vehicleId={order.vehicleId} order={order} />
    </>
  )
}

export function TyreStoreAction({ order, hasStoredSet }: { order?: SwapOrder; hasStoredSet: boolean }) {
  return order ? <TyreStoreActionForOrder order={order} hasStoredSet={hasStoredSet} /> : null
}
