import { useTranslation } from 'react-i18next'
import { Alert, AlertDescription } from '@/components/ui/alert'

type PlannerScheduleNotesProps = {
  /** A running order keeps its time window; only the bay can be set (AUT-2521). */
  timeLocked: boolean
  /** Server reason of a failed save: the sheet stays open and shows it here. */
  error: string | null
  /** The order being scheduled, if any: without a picked bay its save button is disabled and says why. */
  scheduledOrderId: string | undefined
  bayId: string
  startAt: string
  endAt: string
  pending: boolean
}

/** Reasons next to the schedule form: why the time is locked, why saving is off, and why a save failed. */
export function PlannerScheduleNotes({ timeLocked, error, scheduledOrderId, bayId, startAt, endAt, pending }: PlannerScheduleNotesProps) {
  const { t } = useTranslation('workshop')
  const windowValid = Boolean(startAt && endAt) && new Date(endAt) > new Date(startAt)
  const missing = bayId ? (windowValid ? null : 'needWindow') : 'needBay'
  const submitReason = scheduledOrderId && !pending && missing ? (`planner.createSheet.${missing}` as const) : null
  return (
    <>
      {timeLocked && (
        <p data-testid="planner-time-locked" className="text-sm text-muted-foreground">
          {t('planner.createSheet.timeLocked')}
        </p>
      )}
      {error && (
        <Alert variant="destructive" data-testid="planner-schedule-error">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {submitReason && (
        <p data-testid="planner-submit-reason" className="text-sm text-muted-foreground">
          {t(submitReason)}
        </p>
      )}
    </>
  )
}
