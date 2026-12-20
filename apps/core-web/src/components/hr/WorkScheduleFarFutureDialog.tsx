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
import { formatIsoDateOnly } from '@/lib/format'

type WorkScheduleFarFutureDialogProps = {
  /** The date to confirm, or null while no question is open. */
  date: string | null
  onConfirm: () => void
  onCancel: () => void
}

/** Asks once when a version starts more than 12 months ahead, the usual sign of a year typo (AUT-3042). */
export function WorkScheduleFarFutureDialog({ date, onConfirm, onCancel }: WorkScheduleFarFutureDialogProps) {
  const { t } = useTranslation('hr')
  return (
    <AlertDialog open={date !== null} onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent data-testid='schedule-far-future-dialog'>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('workSchedule.farFutureTitle')}</AlertDialogTitle>
          <AlertDialogDescription>
            {t('workSchedule.farFutureDescription', { date: date ? formatIsoDateOnly(date) : '' })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('workSchedule.farFutureBack')}</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>{t('workSchedule.farFutureConfirm')}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
