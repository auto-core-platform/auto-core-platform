import { useState } from 'react'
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
  /** Day preset in a side that never had one, so only the time is left to type. */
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
  date: string
  onDateChange: (date: string) => void
  onChange: (iso: string) => void
}

/**
 * The day a side shows: the one of its time, else the last one it had, else the preset. Clearing only the time keeps
 * the day; a cleared date stays empty, so no hidden day is ever booked.
 */
function useShownDate(iso: string, preset: string, timezone: string) {
  const [isoDate] = splitLocal(iso, timezone)
  const [kept, setKept] = useState<string | null>(null)
  if (isoDate && isoDate !== kept) setKept(isoDate)
  return [isoDate || (kept ?? preset), setKept] as const
}

/** One date + 24-hour time pair in the site timezone; both always show German format, whatever the browser locale. */
function WindowField({ id, label, timeLabel, iso, timezone, disabled, date, onDateChange, onChange }: WindowFieldProps) {
  const [, time] = splitLocal(iso, timezone)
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
          onChange={(nextDate) => {
            onDateChange(nextDate)
            onChange(nextDate ? fromLocal(nextDate, time || DEFAULT_TIME, timezone) : '')
          }}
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
  const [startDate, setStartDate] = useShownDate(startAt, defaultDate, timezone)
  const [endDate, setEndDate] = useShownDate(endAt, startDate, timezone)
  return (
    <div className="grid grid-cols-1 gap-3">
      <WindowField id="planner-start" label={t('planner.createSheet.start')} timeLabel={t('planner.createSheet.startTime')}
        iso={startAt} timezone={timezone} disabled={disabled} date={startDate} onDateChange={setStartDate} onChange={onStartChange} />
      <WindowField id="planner-end" label={t('planner.createSheet.end')} timeLabel={t('planner.createSheet.endTime')}
        iso={endAt} timezone={timezone} disabled={disabled}
        date={endDate} onDateChange={setEndDate} onChange={onEndChange} />
    </div>
  )
}
