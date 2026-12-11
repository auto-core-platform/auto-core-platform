import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TyreSet } from '@/api/tyre-storage'
import { Button } from '@/components/ui/button'
import { TyreSwapDialog } from './TyreSwapDialog'
import type { SwapOrder } from './use-tyre-swap'

type Props = { order?: SwapOrder; sets: readonly TyreSet[]; allowed: boolean }

/** "Räderwechsel" button of an open work order; only while a set is stored and the member may check sets in and out. */
export function TyreSwapAction({ order, sets, allowed }: Props) {
  const { t } = useTranslation('inventory')
  const [open, setOpen] = useState(false)
  if (!order || !allowed || !sets.some((set) => set.status === 'IN_STORAGE')) return null
  return (
    <>
      <Button type="button" variant="outline" size="sm" className="min-h-11 sm:min-h-9" onClick={() => setOpen(true)}>
        {t('tyreStorage.swap.open')}
      </Button>
      <TyreSwapDialog open={open} onOpenChange={setOpen} order={order} />
    </>
  )
}
