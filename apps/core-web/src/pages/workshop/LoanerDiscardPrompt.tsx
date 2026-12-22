import { useState } from 'react'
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

/** Closing a protocol with entries asks first; an untouched one closes at once. */
export function useLoanerDiscardGuard(dirty: boolean, onClose: () => void) {
  const [asking, setAsking] = useState(false)
  return {
    asking,
    requestClose: () => (dirty ? setAsking(true) : onClose()),
    keepEditing: () => setAsking(false),
    discard: onClose,
  }
}

export function LoanerDiscardPrompt({ guard }: { guard: ReturnType<typeof useLoanerDiscardGuard> }) {
  const { t } = useTranslation('workshop')
  return (
    <AlertDialog open={guard.asking} onOpenChange={(open) => !open && guard.keepEditing()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('loaner.discard.title')}</AlertDialogTitle>
          <AlertDialogDescription>{t('loaner.discard.body')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className='min-h-11'>{t('loaner.discard.keep')}</AlertDialogCancel>
          <AlertDialogAction className='min-h-11' onClick={guard.discard}>
            {t('loaner.discard.confirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
