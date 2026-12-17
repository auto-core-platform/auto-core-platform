import { useTranslation } from 'react-i18next'
import { DateField } from '@/components/ui/date-field'
import { TimeField } from '@/components/ui/time-field'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Label } from '@/components/ui/label'
import { formatIsoDateTimeInZone, zonedWallClockToUtc } from '@/lib/format'

type PlannerTimeFieldsProps = {
  timezone: string
  startAt: string
  endAt: string
  /** A running order keeps its window (AUT-2521). */
  disabled: boolean
  onStartChange: (iso: string) => void
  onEndChange: (iso: string) => void
}

const DEFAULT_TIME = '08:00'

type WindowFieldProps = {
  id: string
  label: string
  timeLabel: string
  iso: string
  timezone: string
  disabled: boolean
  onChange: (iso: string) => void
}

/** One date + 24-hour time pair in the site timezone; both always show German format, whatever the browser locale. */
function WindowField({ id, label, timeLabel, iso, timezone, disabled, onChange }: WindowFieldProps) {
  const [date, time] = splitLocal(iso, timezone)
  return (
    <div className="space-y-2">
      <Label htmlFor={id} className={REQUIRED_LABEL_CLASS}>{label}</Label>
      <div className="flex items-center gap-2">
        <DateField
          id={id}
          required
          aria-label={label}
          disabled={disabled}
          value={date}
          onChange={(nextDate) => onChange(nextDate ? fromLocal(nextDate, time || DEFAULT_TIME, timezone) : '')}
        />
        <TimeField
          id={`${id}-time`}
          required
          aria-label={timeLabel}
          className="w-24 shrink-0"
          disabled={disabled}
          value={time}
          onChange={(nextTime) => onChange(date && nextTime ? fromLocal(date, nextTime, timezone) : '')}
        />
      </div>
    </div>
  )
}

/** Start and end of the planner sheet as date and time fields in the site timezone. */
export function PlannerTimeFields({ timezone, startAt, endAt, disabled, onStartChange, onEndChange }: PlannerTimeFieldsProps) {
  const { t } = useTranslation('workshop')
  return (
    <div className="grid grid-cols-1 gap-3">
      <WindowField id="planner-start" label={t('planner.createSheet.start')} timeLabel={t('planner.createSheet.startTime')}
        iso={startAt} timezone={timezone} disabled={disabled} onChange={onStartChange} />
      <WindowField id="planner-end" label={t('planner.createSheet.end')} timeLabel={t('planner.createSheet.endTime')}
        iso={endAt} timezone={timezone} disabled={disabled} onChange={onEndChange} />
    </div>
  )
}

/** `[yyyy-MM-dd, HH:mm]` of an ISO instant on the site clock; empty strings while unset. */
function splitLocal(iso: string, timeZone: string): [string, string] {
  const formatted = iso ? formatIsoDateTimeInZone(iso, timeZone) : ''
  if (!formatted) return ['', '']
  const [datePart, timePart] = formatted.split(' ')
  return [datePart, timePart.slice(0, 5)]
}

function fromLocal(date: string, time: string, timeZone: string): string {
  const [year, month, day] = date.split('-').map(Number)
  const [hour, minute] = time.split(':').map(Number)
  return zonedWallClockToUtc(timeZone, year, month, day, hour, minute).toISOString()
}
