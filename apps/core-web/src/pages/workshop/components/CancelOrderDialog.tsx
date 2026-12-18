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
import { buttonVariants } from '@/components/ui/button'

interface CancelOrderDialogProps {
  open: boolean
  isCancelling: boolean
  onClose: () => void
  onConfirm: () => void
}

/** Confirmation before an order is cancelled (AUT-2499); the server re-checks every rule. */
export function CancelOrderDialog({ open, isCancelling, onClose, onConfirm }: CancelOrderDialogProps) {
  const { t } = useTranslation('workshop')
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('statusMenu.dialog.title')}</AlertDialogTitle>
          <AlertDialogDescription>{t('statusMenu.dialog.body')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isCancelling}>{t('statusMenu.dialog.keep')}</AlertDialogCancel>
          <AlertDialogAction
            className={buttonVariants({ variant: 'destructive' })}
            disabled={isCancelling}
            onClick={(event) => {
              event.preventDefault()
              onConfirm()
            }}
          >
            {isCancelling ? t('statusMenu.dialog.cancelling') : t('statusMenu.dialog.confirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
