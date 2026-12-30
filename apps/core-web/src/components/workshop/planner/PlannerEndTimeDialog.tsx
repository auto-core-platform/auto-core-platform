import * as React from 'react'
import { useTranslation } from 'react-i18next'
import type { PlannerBooking } from '@/api/workshop'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { TimeField } from '@/components/ui/time-field'
import { formatLocalDate, parseLocalDate } from '@/features/workshop/planner/planner-time'
import { formatTimeInZone, parseHhMm, zonedWallClockToUtc } from '@/lib/format'
import { endProblem, storedWindow, type PlannerExtendHandler } from './planner-extend'

const REASON_ID = 'planner-end-reason'

function toEndIso(date: string, time: string, timezone: string): string | null {
  if (!date || !time) return null
  const { year, month, day } = parseLocalDate(date)
  const { hour, minute } = parseHhMm(time)
  return zonedWallClockToUtc(timezone, year, month, day, hour, minute).toISOString()
}

/** "Ende wählen": any new end for a booking; the start stays. */
export function PlannerEndTimeDialog({
  booking,
  timezone,
  onClose,
  onSave,
}: {
  booking: PlannerBooking
  timezone: string
  onClose: () => void
  onSave: PlannerExtendHandler
}) {
  const { t } = useTranslation('workshop')
  const { startIso, endIso } = storedWindow(booking)
  const [date, setDate] = React.useState(() => formatLocalDate(new Date(endIso), timezone))
  const [time, setTime] = React.useState(() => formatTimeInZone(endIso, timezone) ?? '')
  const [dateInvalid, setDateInvalid] = React.useState(false)
  const [timeInvalid, setTimeInvalid] = React.useState(false)
  const next = dateInvalid || timeInvalid ? null : toEndIso(date, time, timezone)
  const problem = next ? endProblem(booking, next) : 'missing'
  const reason = problem ? t(`planner.extend.endReason.${problem}`) : null

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent aria-describedby={undefined} data-testid="planner-end-dialog">
        <DialogHeader>
          <DialogTitle>{t('planner.extend.chooseEnd')}</DialogTitle>
          <p className="text-sm font-medium">{booking.orderNumber}</p>
        </DialogHeader>
        <form
          className="space-y-3"
          noValidate
          onSubmit={(event) => {
            event.preventDefault()
            if (!next || problem) return
            onClose()
            onSave(booking, next)
          }}
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="planner-end-date" className={REQUIRED_LABEL_CLASS}>{t('planner.extend.endDate')}</Label>
              <DateField
                id="planner-end-date"
                required
                minDate={formatLocalDate(new Date(startIso), timezone)}
                value={date}
                onChange={setDate}
                onInvalidChange={setDateInvalid}
                data-testid="planner-end-date"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="planner-end-time" className={REQUIRED_LABEL_CLASS}>{t('planner.extend.endTime')}</Label>
              <TimeField
                id="planner-end-time"
                required
                className="min-h-11"
                value={time}
                onChange={setTime}
                onInvalidChange={setTimeInvalid}
              />
            </div>
          </div>
          <Button
            type="submit"
            className="min-h-11 w-full"
            disabled={reason !== null}
            aria-describedby={disabledReasonDescribedBy(REASON_ID, reason)}
          >
            {t('planner.extend.save')}
          </Button>
          <DisabledReason id={REASON_ID} reason={reason} />
        </form>
      </DialogContent>
    </Dialog>
  )
}
