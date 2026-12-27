import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useChangeInventoryLifecycle, useInventoryLifecycle, type InventoryLifecycle, type InventoryLifecycleChange } from '@/api/inventory-lifecycle'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { getErrorMessage } from '@/lib/error-utils'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { formatNumber } from '@/lib/format'

const DONE_KEY = { deactivate: 'deactivated', reactivate: 'reactivated', delete: 'deleted' } as const

/** What is still on the shelf, held for jobs and on order, so deactivating is a decision with the facts. */
function LifecycleFacts({ itemId }: { itemId: string }) {
  const { t } = useTranslation('inventory')
  const { data, isError } = useInventoryLifecycle(itemId, true)
  if (isError) return <p role="alert" className="text-sm text-destructive">{t('lifecycle.loadFailed')}</p>
  return <Facts data={data} />
}

function Facts({ data }: { data: InventoryLifecycle | undefined }) {
  const { t } = useTranslation('inventory')
  const value = (text: string) => (data ? text : '…')
  return (
    <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
      <dt>{t('lifecycle.stock')}</dt>
      <dd className="text-right tabular-nums">{value(formatNumber(data?.stock ?? 0))}</dd>
      <dt>{t('lifecycle.reserved')}</dt>
      <dd className="text-right tabular-nums">{value(formatNumber(data?.reserved ?? 0))}</dd>
      <dt>{t('lifecycle.openOrders')}</dt>
      <dd className="text-right tabular-nums">
        {value(t('lifecycle.openOrdersValue', { orders: data?.openOrders ?? 0, quantity: formatNumber(data?.openOrderQuantity ?? 0) }))}
      </dd>
    </dl>
  )
}

/** Confirms deactivate, reactivate or delete of one part. A refusal stays in the dialog with its reason. */
export function InventoryLifecycleDialog({
  item,
  change,
  onClose,
  onDone,
}: {
  item: { id: string; sku: string }
  change: InventoryLifecycleChange
  onClose: () => void
  onDone?: () => void
}) {
  const { t } = useTranslation(['inventory', 'common'])
  useEffect(() => {
    void ensureNamespaceLoaded('inventory')
  }, [])
  const mutation = useChangeInventoryLifecycle()

  const confirm = () =>
    mutation.mutate(
      { itemId: item.id, change },
      {
        onSuccess: () => {
          toast.success(t(`inventory:lifecycle.${DONE_KEY[change]}`))
          onClose()
          onDone?.()
        },
      },
    )

  return (
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t(`inventory:lifecycle.${change}Title`, { sku: item.sku })}</AlertDialogTitle>
          <AlertDialogDescription>{t(`inventory:lifecycle.${change}Text`)}</AlertDialogDescription>
        </AlertDialogHeader>
        {change === 'deactivate' ? <LifecycleFacts itemId={item.id} /> : null}
        {mutation.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {getErrorMessage(mutation.error, t('inventory:lifecycle.failed'))}
          </p>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel className="min-h-11">{t('common:actions.cancel')}</AlertDialogCancel>
          <Button
            className="min-h-11"
            variant={change === 'delete' ? 'destructive' : 'default'}
            disabled={mutation.isPending}
            onClick={confirm}
          >
            {t(`inventory:lifecycle.${change}`)}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
