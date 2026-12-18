import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { useInventoryCountAction, type InventoryCount } from '@/api/inventory-counts'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createInventoryCountFinishAction, type InventoryCountFinishContext } from '@/features/actions/inventory-count-actions'
import { usePublishMountedRecordActions } from '@/features/actions/use-current-record-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { uncountedInView, type LineFilter } from './inventory-count-logic'

type Props = {
  count: InventoryCount
  filter: LineFilter
  onShowUncounted: () => void
}

/** "Meine Zählung fertig": header button and Cmd+K entry. Asks first while lines of the current view are still uncounted. */
export function InventoryCountFinish({ count, filter, onShowUncounted }: Props) {
  const { t } = useTranslation('inventory')
  const access = useAccess()
  const [askOpen, setAskOpen] = useState(false)
  const { mutate, mutateAsync } = useInventoryCountAction(count.id)
  const uncounted = uncountedInView(count.lines, filter)
  const finish = useCallback(
    () =>
      mutate('finish', {
        onSuccess: () => toast.success(t('inventoryCounts.finish.done')),
        onError: (error) => toast.error(getErrorMessage(error, t('inventoryCounts.errors.finishFailed'))),
      }),
    [mutate, t],
  )
  const context = useMemo<InventoryCountFinishContext>(
    () => ({ requestFinish: () => (uncounted > 0 ? setAskOpen(true) : finish()) }),
    [uncounted, finish],
  )
  const action = useMemo(() => createInventoryCountFinishAction(t), [t])
  const definitions = useMemo(() => [action], [action])
  const records = useMemo(() => [count], [count])
  usePublishMountedRecordActions('inventory_count', records, definitions, context, access, count.countNumber)

  return (
    <>
      <RegistryActionButton action={action} record={count} runContext={context} access={access} variant="secondary" showIcon={false} className="max-sm:min-h-11" />
      <InventoryCountFinishDialog
        uncounted={uncounted}
        open={askOpen}
        onOpenChange={setAskOpen}
        onShowUncounted={onShowUncounted}
        onFinish={async () => {
          await mutateAsync('finish')
          toast.success(t('inventoryCounts.finish.done'))
        }}
      />
    </>
  )
}

type DialogProps = {
  uncounted: number
  open: boolean
  onOpenChange: (open: boolean) => void
  onShowUncounted: () => void
  onFinish: () => Promise<unknown>
}

function InventoryCountFinishDialog({ uncounted, open, onOpenChange, onShowUncounted, onFinish }: DialogProps) {
  const { t } = useTranslation('inventory')
  const [pending, setPending] = useState(false)
  const confirm = async () => {
    setPending(true)
    try {
      await onFinish()
      onOpenChange(false)
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('inventoryCounts.errors.finishFailed')))
    } finally {
      setPending(false)
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent fullScreenOnPhone className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('inventoryCounts.finish.title')}</DialogTitle>
        </DialogHeader>
        <p className="text-sm" data-testid="inventory-count-finish-uncounted">
          {t('inventoryCounts.finish.uncounted', { count: uncounted })}
        </p>
        <DialogFooter className="max-sm:gap-2">
          <Button
            type="button"
            variant="link"
            className="min-h-11"
            onClick={() => {
              onShowUncounted()
              onOpenChange(false)
            }}
          >
            {t('inventoryCounts.complete.showUncounted')}
          </Button>
          <Button variant="outline" className="max-sm:min-h-11" onClick={() => onOpenChange(false)}>
            {t('inventoryCounts.complete.back')}
          </Button>
          <Button className="max-sm:min-h-11" disabled={pending} onClick={() => void confirm()}>
            {t('inventoryCounts.finish.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
