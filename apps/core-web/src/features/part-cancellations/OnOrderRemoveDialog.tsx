import type { OnOrderPart, PartCancellationWish } from '@/api/part-cancellations'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { OnOrderParts } from './OnOrderParts'
import { useCancellationTexts } from './use-cancellation-texts'

export function OnOrderRemoveDialog({ parts, wish, onWishChange, onClose, onConfirm }: {
  parts: OnOrderPart[]
  wish: PartCancellationWish
  onWishChange: (wish: PartCancellationWish) => void
  onClose: () => void
  onConfirm: () => void
}) {
  const { t } = useCancellationTexts()
  return (
    <AlertDialog open={parts.length > 0} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent className="w-[calc(100vw-2rem)] max-w-lg">
        <AlertDialogHeader>
          <AlertDialogTitle>{t('partCancellation.removeLineTitle')}</AlertDialogTitle>
        </AlertDialogHeader>
        <OnOrderParts parts={parts} wish={wish} onWishChange={onWishChange} />
        <AlertDialogFooter className="gap-2">
          <AlertDialogCancel className="min-h-11">{t('partCancellation.back')}</AlertDialogCancel>
          <AlertDialogAction className="min-h-11" onClick={onConfirm}>
            {t('partCancellation.removeLine')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
