import { useTranslation } from 'react-i18next'
import { DateField } from '@/components/ui/date-field'
import { TimeField } from '@/components/ui/time-field'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Label } from '@/components/ui/label'
import { fromLocal, splitLocal } from '@/lib/site-local-time'

type PlannerTimeFieldsProps = {
  timezone: string
  startAt: string
  endAt: string
  /** A running order keeps its window (AUT-2521). */
  disabled: boolean
  /** Day shown while a side is still empty, so only the time is left to type. */
  defaultDate?: string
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
  defaultDate: string
  onChange: (iso: string) => void
}

/** One date + 24-hour time pair in the site timezone; both always show German format, whatever the browser locale. */
function WindowField({ id, label, timeLabel, iso, timezone, disabled, defaultDate, onChange }: WindowFieldProps) {
  const [isoDate, time] = splitLocal(iso, timezone)
  const date = isoDate || defaultDate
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
export function PlannerTimeFields({ timezone, startAt, endAt, disabled, defaultDate = '', onStartChange, onEndChange }: PlannerTimeFieldsProps) {
  const { t } = useTranslation('workshop')
  return (
    <div className="grid grid-cols-1 gap-3">
      <WindowField id="planner-start" label={t('planner.createSheet.start')} timeLabel={t('planner.createSheet.startTime')}
        iso={startAt} timezone={timezone} disabled={disabled} defaultDate={defaultDate} onChange={onStartChange} />
      <WindowField id="planner-end" label={t('planner.createSheet.end')} timeLabel={t('planner.createSheet.endTime')}
        iso={endAt} timezone={timezone} disabled={disabled}
        defaultDate={splitLocal(startAt, timezone)[0] || defaultDate} onChange={onEndChange} />
    </div>
  )
}
