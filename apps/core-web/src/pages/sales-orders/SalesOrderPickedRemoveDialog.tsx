import { useTranslation } from 'react-i18next'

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
import { formatQuantityLocalized } from '@/lib/format'

/** Asked before a line with picked parts is removed: the parts go back to their bin. */
export function SalesOrderPickedRemoveDialog({ picked, onClose, onConfirm }: {
  picked: number
  onClose: () => void
  onConfirm: () => void
}) {
  const { t, i18n } = useTranslation('sales')
  return (
    <AlertDialog open={picked > 0} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent className="w-[calc(100vw-2rem)] max-w-lg">
        <AlertDialogHeader>
          <AlertDialogTitle>{t('orders.detail.removePickedTitle')}</AlertDialogTitle>
          <AlertDialogDescription>
            {t('orders.detail.removePickedHint', { quantity: formatQuantityLocalized(picked, i18n.language) })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="gap-2">
          <AlertDialogCancel className="min-h-11">{t('shared.cancel')}</AlertDialogCancel>
          <AlertDialogAction className="min-h-11" onClick={onConfirm}>
            {t('orders.detail.removePickedConfirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
