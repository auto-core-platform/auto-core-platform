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
import { formatLocalDate } from '@/features/workshop/planner/planner-time'
import { formatTimeInZone } from '@/lib/format'
import { formatDateTime } from '@/lib/format/display'
import type { usePlannerDragAndDrop } from '@/pages/workshop/hooks/usePlannerDragAndDrop'

type Props = {
  drag: Pick<
    ReturnType<typeof usePlannerDragAndDrop>,
    'pendingOutsideHours' | 'confirmOutsideHours' | 'cancelOutsideHours'
  >
  timezone: string
}

/** Times only within one day; with the dates when the window runs over several. */
function rangeLabel(start: Date, end: Date, timezone: string): string {
  const sameDay = formatLocalDate(start, timezone) === formatLocalDate(end, timezone)
  const format = (value: Date) =>
    sameDay ? formatTimeInZone(value.toISOString(), timezone) : formatDateTime(value, { timeZone: timezone })
  return `${format(start)}–${format(end)}`
}

/** Asks before a dropped booking is saved with a window outside the opening hours (AUT-2063). */
export function PlannerOutsideHoursDialog({ drag, timezone }: Props) {
  const { t } = useTranslation('workshop')
  const { pendingOutsideHours: pending, confirmOutsideHours, cancelOutsideHours } = drag
  const range = pending ? rangeLabel(pending.startAt, pending.endAt, timezone) : ''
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
            {t('planner.outsideHoursDialog.message', { range, hours: hoursLabel })}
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
