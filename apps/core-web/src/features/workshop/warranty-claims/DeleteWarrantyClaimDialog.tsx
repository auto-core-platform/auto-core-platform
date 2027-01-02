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
import { cn } from '@/lib/utils'

type DeleteWarrantyClaimDialogProps = {
  open: boolean
  isDeleting: boolean
  /** The draft was filed again from a rejected claim, which deleting it reopens (AUT-4234). */
  reopensRejected: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
}

export function DeleteWarrantyClaimDialog({ open, isDeleting, reopensRejected, onOpenChange, onConfirm }: DeleteWarrantyClaimDialogProps) {
  const { t } = useTranslation('workshop')
  return (
    <AlertDialog open={open} onOpenChange={(next) => !isDeleting && onOpenChange(next)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('warranty.editor.deleteTitle')}</AlertDialogTitle>
          <AlertDialogDescription>
            {t(reopensRejected ? 'warranty.editor.deleteRefiledDescription' : 'warranty.editor.deleteDescription')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isDeleting} className='max-sm:min-h-11'>
            {t('warranty.editor.cancel')}
          </AlertDialogCancel>
          <AlertDialogAction
            disabled={isDeleting}
            className={cn(buttonVariants({ variant: 'destructive' }), 'max-sm:min-h-11')}
            onClick={(event) => {
              event.preventDefault()
              onConfirm()
            }}
          >
            {t('warranty.editor.deleteDraft')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
