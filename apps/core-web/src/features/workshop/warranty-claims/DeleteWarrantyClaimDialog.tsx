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
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
}

export function DeleteWarrantyClaimDialog({ open, isDeleting, onOpenChange, onConfirm }: DeleteWarrantyClaimDialogProps) {
  const { t } = useTranslation('workshop')
  return (
    <AlertDialog open={open} onOpenChange={(next) => !isDeleting && onOpenChange(next)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('warranty.editor.deleteTitle')}</AlertDialogTitle>
          <AlertDialogDescription>{t('warranty.editor.deleteDescription')}</AlertDialogDescription>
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
