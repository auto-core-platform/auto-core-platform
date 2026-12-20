import { useTranslation } from 'react-i18next'

import { LeaveMinutesSummary } from '@/components/hr/LeaveMinutesSummary'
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

type NegativeLeaveDialogProps = {
  remainingMinutes: number | null
  avgMinutes: number
  onConfirm: () => void
  onCancel: () => void
}

export function NegativeLeaveDialog({ remainingMinutes, avgMinutes, onConfirm, onCancel }: NegativeLeaveDialogProps) {
  const { t } = useTranslation('hr')
  return (
    <AlertDialog open={remainingMinutes !== null} onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('employees.detailSheet.negativeTitle')}</AlertDialogTitle>
          <AlertDialogDescription>
            {t('employees.detailSheet.negativeBody')}{' '}
            {remainingMinutes !== null ? (
              <strong data-testid='negative-leave-remaining'>
                <LeaveMinutesSummary minutes={remainingMinutes} avgMinutesPerWorkday={avgMinutes} />
              </strong>
            ) : null}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className='min-h-11'>{t('employees.detailSheet.negativeCancel')}</AlertDialogCancel>
          <AlertDialogAction className='min-h-11' onClick={onConfirm}>
            {t('employees.detailSheet.negativeConfirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
