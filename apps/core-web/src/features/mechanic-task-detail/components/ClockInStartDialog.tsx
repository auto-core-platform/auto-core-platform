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

type ClockInStartDialogProps = {
  open: boolean
  pending: boolean
  savingNotes: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
}

/** AUT-1492: the start was refused because the mechanic is not clocked in; one tap books "Kommen" and starts. */
export function ClockInStartDialog({ open, pending, savingNotes, onOpenChange, onConfirm }: ClockInStartDialogProps) {
  const { t } = useTranslation('workshop')

  return (
    <AlertDialog open={open} onOpenChange={lockedWhile(savingNotes, onOpenChange)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('mechanic.taskDetail.clockInStart.title')}</AlertDialogTitle>
          <AlertDialogDescription>{t('mechanic.taskDetail.clockInStart.message')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="gap-4">
          <AlertDialogCancel className="min-h-11" disabled={savingNotes}>{t('actions.cancel')}</AlertDialogCancel>
          <Button className="min-h-11" onClick={onConfirm} disabled={pending}>
            {t('mechanic.taskDetail.clockInStart.confirm')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
