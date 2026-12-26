import { useCallback, useState, type ReactNode } from 'react'
import { useOnOrderParts, type OnOrderScope } from '@/api/part-cancellations'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { RunActionButton } from '@/features/actions/RunActionButton'
import { OnOrderNotice } from './OnOrderNotice'
import { usePartCancelTexts } from './use-part-cancel-texts'

/**
 * Removing a line whose part is on order asks first and shows what is on order; other lines go at once.
 * Render `dialog` next to the lines and call `guard` instead of removing.
 */
export function useOnOrderLineGuard(scope: OnOrderScope): {
  guard: (lineId: string | undefined, remove: () => void) => void
  dialog: ReactNode
} {
  const { t, actions } = usePartCancelTexts()
  const onOrder = useOnOrderParts(scope)
  const [pending, setPending] = useState<{ lineId: string; remove: () => void } | null>(null)
  const parts = onOrder.data
  const guard = useCallback(
    (lineId: string | undefined, remove: () => void) => {
      if (lineId && parts?.some((part) => part.lineId === lineId)) setPending({ lineId, remove })
      else remove()
    },
    [parts],
  )
  const close = useCallback(() => setPending(null), [])
  const confirm = useCallback(() => {
    pending?.remove()
    setPending(null)
  }, [pending])

  const dialog = pending ? (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t('partCancel.removeLineTitle')}</DialogTitle>
        </DialogHeader>
        <OnOrderNotice {...scope} lineId={pending.lineId} />
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" className="min-h-11" data-action-exempt="ui-state" onClick={close}>
            {t('partCancel.back')}
          </Button>
          <RunActionButton action={actions.removeLine} variant="destructive" onRun={confirm} />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  ) : null

  return { guard, dialog }
}

/** The same guard for the lines of a customer order, which are removed by their position. */
export function useSalesLineRemoveGuard(
  salesOrderId: string | undefined,
  items: readonly { order_item_id?: string }[],
  remove: (index: number) => void,
) {
  const { guard, dialog } = useOnOrderLineGuard({ salesOrderId })
  return { remove: (index: number) => guard(items[index]?.order_item_id, () => remove(index)), dialog }
}
