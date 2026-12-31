import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useDeletePurchaseInvoice } from '@/api/usePurchaseInvoices'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/format'

export type PurchaseBillDeleteTarget = {
  id: string
  number: string | null | undefined
  vendorName: string | null | undefined
  amount: number | null
  /** The received e-invoice stays in the archive (AUT-4302). */
  hasEInvoice?: boolean
}

type Props = {
  target: PurchaseBillDeleteTarget | null
  onClose: () => void
  /** Runs right before the request, e.g. to drop a pending autosave. */
  onBeforeDelete?: () => void
  onDeleted?: () => void
}

export function PurchaseBillDeleteDialog({ target, onClose, onBeforeDelete, onDeleted }: Props) {
  const { t } = useTranslation('finance')
  const mutation = useDeletePurchaseInvoice()

  const confirm = async () => {
    if (!target) return
    onBeforeDelete?.()
    try {
      await mutation.mutateAsync(target.id)
      toast.success(t('purchaseBills.list.deleted'))
      onClose()
      onDeleted?.()
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('purchaseBills.list.deleteFailed')))
      onClose()
    }
  }

  return (
    <AlertDialog open={target !== null} onOpenChange={(open) => !open && !mutation.isPending && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('purchaseBills.delete.title')}</AlertDialogTitle>
          <AlertDialogDescription>
            {t('purchaseBills.delete.question', {
              number: target?.number || t('purchaseBills.delete.noNumber'),
              vendor: target?.vendorName ?? t('placeholders.missing', { ns: 'common' }),
              amount: target?.amount == null ? '–' : formatCurrency(target.amount),
            })}
            {target?.hasEInvoice && ` ${t('purchaseBills.eInvoice.deleteKeepsFile')}`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="max-md:min-h-11" disabled={mutation.isPending}>
            {t('actions.cancel')}
          </AlertDialogCancel>
          <AlertDialogAction
            className={cn(buttonVariants({ variant: 'destructive' }), 'max-md:min-h-11')}
            disabled={mutation.isPending}
            aria-busy={mutation.isPending}
            onClick={(event) => {
              event.preventDefault()
              void confirm()
            }}
          >
            {t('actions.delete')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
