import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import type { TyreSet } from '@/api/tyre-storage'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { canSwapTyreSets, createTyreSwapAction } from '@/features/actions/tyre-set-row-actions'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { ROW_ACTION } from '@/components/document/DocumentRows'
import { TyreSwapDialog } from './TyreSwapDialog'
import type { SwapOrder } from './use-tyre-swap'

type Props = { order: SwapOrder; sets: readonly TyreSet[] }

/** "Räderwechsel" button of an open work order, also opened by `?action=tyreSet.swap` (Cmd+K) under the same gate. */
function TyreSwapActionForOrder({ order, sets }: Props) {
  const { t } = useTranslation('inventory')
  const access = useAccess()
  const [open, setOpen] = useState(false)
  const hasStoredSet = sets.some((set) => set.status === 'IN_STORAGE')
  const openSwap = useCallback(() => {
    if (hasStoredSet && canSwapTyreSets(access)) setOpen(true)
  }, [hasStoredSet, access])
  useActionParamOpen(ENTITY_ACTION_IDS.tyreSetSwap, openSwap)
  return (
    <>
      <RegistryActionButton
        className={ROW_ACTION}
        size="sm"
        action={createTyreSwapAction(t)}
        record={{ orderId: order.id, hasStoredSet }}
        runContext={{ navigate: () => undefined, page: { openSwap } }}
        access={access}
        showIcon={false}
      />
      <TyreSwapDialog open={open} onOpenChange={setOpen} order={order} />
    </>
  )
}

export function TyreSwapAction({ order, sets }: { order?: SwapOrder; sets: readonly TyreSet[] }) {
  return order ? <TyreSwapActionForOrder order={order} sets={sets} /> : null
}
