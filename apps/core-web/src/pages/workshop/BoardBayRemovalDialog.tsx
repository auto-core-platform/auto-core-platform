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

/** Asks before a planned order loses its bay: the slot stays, the order moves to "Ohne Arbeitsplatz" (AUT-2512). */
export function BoardBayRemovalDialog({
  orderNumber,
  onConfirm,
  onCancel,
}: {
  orderNumber: string | null
  onConfirm: () => void
  onCancel: () => void
}) {
  const { t } = useTranslation('workshop')
  return (
    <AlertDialog open={orderNumber !== null} onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent data-testid="board-bay-removal-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>{t('board.bayRemoval.title')}</AlertDialogTitle>
          <AlertDialogDescription>{t('board.bayRemoval.description', { orderNumber: orderNumber ?? '' })}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="gap-2 sm:flex-wrap">
          <AlertDialogCancel className="min-h-11" data-testid="board-bay-removal-cancel">
            {t('board.bayRemoval.cancel')}
          </AlertDialogCancel>
          <AlertDialogAction className="min-h-11" data-testid="board-bay-removal-confirm" onClick={onConfirm}>
            {t('board.bayRemoval.confirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
