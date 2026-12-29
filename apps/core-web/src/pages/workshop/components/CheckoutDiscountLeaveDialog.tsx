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

const TEXTS = { discount: 'checkout.discountLeave', scans: 'orderPage.scanLeave', both: 'orderPage.bothLeave' } as const

/** AUT-4046: leaving would lose a discount that is not stored on a draft, or scans that are not on their task yet. */
export function CheckoutDiscountLeaveDialog({
  open,
  lost,
  onStay,
  onDiscard,
}: {
  open: boolean
  lost: keyof typeof TEXTS
  onStay: () => void
  onDiscard: () => void
}) {
  const { t } = useTranslation('workshop')
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onStay()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t(`${TEXTS[lost]}.title`)}</AlertDialogTitle>
          <AlertDialogDescription>{t(`${TEXTS[lost]}.body`)}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className='max-sm:min-h-11'>{t('checkout.discountLeave.stay')}</AlertDialogCancel>
          <AlertDialogAction className='max-sm:min-h-11' onClick={onDiscard}>
            {t(`${TEXTS[lost]}.discard`)}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
