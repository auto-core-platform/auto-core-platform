import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import type { TyreSet } from '@/api/tyre-storage'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createTyreSwapAction } from '@/features/actions/tyre-set-row-actions'
import { TyreSwapDialog } from './TyreSwapDialog'
import type { SwapOrder } from './use-tyre-swap'

type Props = { order?: SwapOrder; sets: readonly TyreSet[] }

/** "Räderwechsel" button of an open work order; only while a set is stored and the member may check sets in and out. */
export function TyreSwapAction({ order, sets }: Props) {
  const { t } = useTranslation('inventory')
  const access = useAccess()
  const [open, setOpen] = useState(false)
  if (!order) return null
  return (
    <>
      <RegistryActionButton
        className="min-h-11 sm:min-h-9"
        size="sm"
        action={createTyreSwapAction(t)}
        record={{ hasStoredSet: sets.some((set) => set.status === 'IN_STORAGE') }}
        runContext={{ openSwap: () => setOpen(true) }}
        access={access}
        showIcon={false}
      />
      <TyreSwapDialog open={open} onOpenChange={setOpen} order={order} />
    </>
  )
}
