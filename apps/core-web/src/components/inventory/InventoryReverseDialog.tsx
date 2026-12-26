import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useReverseInventoryTransaction } from '@/api/inventory'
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
import { getErrorMessage } from '@/lib/error-utils'

export function InventoryReverseDialog({
  itemId,
  targetId,
  isReceipt = false,
  onClose,
}: {
  itemId?: string
  targetId: string | null
  /** A manual goods receipt instead of a stock adjustment. */
  isReceipt?: boolean
  onClose: () => void
}) {
  const { t } = useTranslation(['inventory', 'common'])
  const reverseMutation = useReverseInventoryTransaction(itemId ?? '')

  const handleConfirmReverse = async () => {
    if (!targetId) return
    try {
      await reverseMutation.mutateAsync(targetId)
      toast.success(t('ledger.reverseSuccess'))
      onClose()
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, t('ledger.reverseFailed')))
    }
  }

  return (
    <AlertDialog open={Boolean(targetId)} onOpenChange={(next) => { if (!next) onClose() }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t(isReceipt ? 'ledger.reverseReceiptTitle' : 'ledger.reverseConfirmTitle')}</AlertDialogTitle>
          <AlertDialogDescription>{t('ledger.reverseConfirmDescription')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="max-sm:min-h-11">{t('common:actions.cancel')}</AlertDialogCancel>
          <AlertDialogAction
            className="max-sm:min-h-11"
            disabled={reverseMutation.isPending}
            onClick={() => void handleConfirmReverse()}
          >
            {t('ledger.reverseAction')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
