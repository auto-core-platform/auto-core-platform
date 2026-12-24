import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { lockedWhile } from './locked-while'

type CompleteTaskDialogProps = {
  open: boolean
  pending: boolean
  savingNotes: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
}

export function CompleteTaskDialog({ open, pending, savingNotes, onOpenChange, onConfirm }: CompleteTaskDialogProps) {
  const { t } = useTranslation('workshop')

  return (
    <AlertDialog open={open} onOpenChange={lockedWhile(savingNotes, onOpenChange)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('mechanic.taskDetail.complete.title')}</AlertDialogTitle>
          <AlertDialogDescription className="sr-only">{t('mechanic.taskDetail.complete.message')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="gap-4">
          <AlertDialogCancel className="min-h-11" disabled={savingNotes}>{t('actions.cancel')}</AlertDialogCancel>
          <Button className="min-h-11" onClick={onConfirm} disabled={pending}>
            {t('mechanic.taskDetail.complete.confirm')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
