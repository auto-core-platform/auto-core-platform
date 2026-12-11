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
import { formatTimeInZone } from '@/lib/format'
import type { usePlannerDragAndDrop } from '@/pages/workshop/hooks/usePlannerDragAndDrop'

type Props = {
  drag: Pick<
    ReturnType<typeof usePlannerDragAndDrop>,
    'pendingOutsideHours' | 'confirmOutsideHours' | 'cancelOutsideHours'
  >
  timezone: string
}

/** Asks before a dropped booking is saved with a window outside the opening hours (AUT-2063). */
export function PlannerOutsideHoursDialog({ drag, timezone }: Props) {
  const { t } = useTranslation('workshop')
  const { pendingOutsideHours: pending, confirmOutsideHours, cancelOutsideHours } = drag
  const range = pending
    ? `${formatTimeInZone(pending.startAt.toISOString(), timezone)}–${formatTimeInZone(pending.endAt.toISOString(), timezone)}`
    : ''
  const hours = pending?.hours
  const hoursLabel =
    !hours || hours.isClosed || !hours.openTime || !hours.closeTime
      ? t('planner.outsideHoursDialog.closed')
      : `${hours.openTime}–${hours.closeTime}`

  return (
    <AlertDialog open={pending !== null} onOpenChange={(open) => !open && cancelOutsideHours()}>
      <AlertDialogContent data-testid="planner-outside-hours-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>{t('planner.outsideHoursDialog.title')}</AlertDialogTitle>
          <AlertDialogDescription>
            {t('planner.outsideHoursDialog.description', { range, hours: hoursLabel })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="max-md:min-h-11">{t('planner.outsideHoursDialog.cancel')}</AlertDialogCancel>
          <AlertDialogAction className="max-md:min-h-11" onClick={confirmOutsideHours}>
            {t('planner.outsideHoursDialog.confirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
