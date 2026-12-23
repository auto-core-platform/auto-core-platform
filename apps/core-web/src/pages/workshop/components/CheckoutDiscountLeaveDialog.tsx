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

/** AUT-4046: leaving would lose a discount that is not stored on a draft. */
export function CheckoutDiscountLeaveDialog({
  open,
  onStay,
  onDiscard,
}: {
  open: boolean
  onStay: () => void
  onDiscard: () => void
}) {
  const { t } = useTranslation('workshop')
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onStay()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('checkout.discountLeave.title')}</AlertDialogTitle>
          <AlertDialogDescription>{t('checkout.discountLeave.body')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className='max-sm:min-h-11'>{t('checkout.discountLeave.stay')}</AlertDialogCancel>
          <AlertDialogAction className='max-sm:min-h-11' onClick={onDiscard}>
            {t('checkout.discountLeave.discard')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
