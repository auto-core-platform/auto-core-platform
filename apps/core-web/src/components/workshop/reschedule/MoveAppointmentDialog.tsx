import { useTranslation } from 'react-i18next'
import type { SavedTimes } from '@/components/workshop/planner/planner-reschedule-notice'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import {
  hasMoveWarning,
  moveFieldsFrom,
  type MoveAppointmentTarget,
  type MoveDayCheck,
  type MoveWindow,
} from '@/features/workshop/reschedule/move-appointment'
import { addLocalDays, formatLocalDate } from '@/features/workshop/planner/planner-time'
import { MoveAppointmentFields } from './MoveAppointmentFields'
import { PlannerBayFitNote } from '@/components/workshop/planner/PlannerBayFitNote'
import { useMoveAppointment, type MoveAppointmentForm } from './useMoveAppointment'

const REASON_ID = 'move-appointment-reason'
/** The server accepts schedules up to two years ahead. */
const FUTURE_DAYS = 730
const NO_PLANNER_DATA = { bays: [], bookings: [], onlineRequests: [] }
const NO_WINDOW = { startAt: '', endAt: '' }

function MoveWarnings({ check }: { check: MoveDayCheck | null }) {
  const { t } = useTranslation('workshop')
  if (!check || !hasMoveWarning(check)) return null
  return (
    <Alert data-testid="move-warnings">
      <AlertDescription>
        {check.outsideHours && <p>{t('moveAppointment.warning.outsideHours', { hours: check.outsideHours })}</p>}
        {check.mechanicAway && <p>{t('moveAppointment.warning.mechanicAway')}</p>}
        {check.mechanicOrderNumber && (
          <p>{t('moveAppointment.warning.mechanicBusy', { orderNumber: check.mechanicOrderNumber })}</p>
        )}
      </AlertDescription>
    </Alert>
  )
}

/** AUT-4141: the chosen bay cannot do the order's appointment type. */
function MoveBayFitNote({ form, orderId }: { form: MoveAppointmentForm; orderId: string }) {
  const { bays, bookings, onlineRequests } = form.planner.data ?? NO_PLANNER_DATA
  const { startAt, endAt } = form.window ?? NO_WINDOW
  return (
    <PlannerBayFitNote
      requirement={form.bayRequirement}
      bayId={form.fields.bayId}
      bays={bays}
      bookings={bookings}
      onlineRequests={onlineRequests}
      startAt={startAt}
      endAt={endAt}
      ignoreOrderId={orderId}
      occupancyKnown={Boolean(form.planner.data)}
      onSwitch={(bayId) => form.change({ bayId })}
    />
  )
}

type FormProps = {
  target: MoveAppointmentTarget
  timezone: string
  onMoved: (window: MoveWindow, saved?: SavedTimes) => void
  onConflict: () => void
}

function MoveAppointmentFormBody({ target, timezone, onMoved, onConflict }: FormProps) {
  const { t } = useTranslation('workshop')
  const form = useMoveAppointment({ target, timezone, onMoved, onConflict })
  const today = formatLocalDate(new Date(), timezone)
  const booked = moveFieldsFrom(target, timezone)
  return (
    <form className="space-y-3" onSubmit={form.submit} noValidate>
      <MoveAppointmentFields
        form={form}
        target={target}
        currentMinutes={booked.durationMinutes}
        // An overdue appointment keeps its own past day selectable.
        minDate={booked.date < today ? booked.date : today}
        maxDate={addLocalDays(today, FUTURE_DAYS)}
        timezone={timezone}
      />
      <MoveWarnings check={form.check} />
      <MoveBayFitNote form={form} orderId={target.orderId} />
      {form.error && (
        <Alert variant="destructive" data-testid="move-error">
          <AlertDescription>{form.error}</AlertDescription>
        </Alert>
      )}
      {form.planner.isError && (
        <Button type="button" variant="outline" className="min-h-11 w-full" data-action-exempt="ui-state" onClick={() => void form.planner.refetch()}>
          {t('moveAppointment.retry')}
        </Button>
      )}
      <Button
        type="submit"
        className="min-h-11 w-full"
        disabled={form.reason !== null || form.pending}
        aria-describedby={disabledReasonDescribedBy(REASON_ID, form.reason)}
        data-testid="move-save"
      >
        {hasMoveWarning(form.check) ? t('moveAppointment.saveAnyway') : t('moveAppointment.save')}
      </Button>
      <DisabledReason id={REASON_ID} reason={form.reason} />
    </form>
  )
}

/** "Termin verschieben": move a booked appointment to any day, from the planner card or the order page. */
export function MoveAppointmentDialog({
  target,
  timezone,
  onClose,
  onMoved,
}: {
  target: MoveAppointmentTarget | null
  timezone: string
  onClose: () => void
  /** Called after the server accepted the move; the dialog closes itself. */
  onMoved: (target: MoveAppointmentTarget, window: MoveWindow, saved?: SavedTimes) => void
}) {
  const { t } = useTranslation('workshop')
  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent aria-describedby={undefined} className="max-h-[90dvh] overflow-y-auto" data-testid="move-appointment-dialog">
        {target && (
          <>
            <DialogHeader>
              <DialogTitle>{t('moveAppointment.title')}</DialogTitle>
              <p className="text-sm font-medium">
                {target.customerName ? `${target.orderNumber} · ${target.customerName}` : target.orderNumber}
              </p>
            </DialogHeader>
            <MoveAppointmentFormBody
              key={target.orderId}
              target={target}
              timezone={timezone}
              onConflict={onClose}
              onMoved={(window, saved) => {
                onClose()
                onMoved(target, window, saved)
              }}
            />
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
