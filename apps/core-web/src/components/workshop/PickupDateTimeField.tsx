import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DateField } from '@/components/ui/date-field'
import { TimeField } from '@/components/ui/time-field'
import { DEFAULT_PICKUP_TIME } from '@/features/workshop/intake-commitments'

/** Splits a `YYYY-MM-DDTHH:mm` value into its date and time part. */
function splitDateTime(value: string): { date: string; time: string } {
  const [date = '', time = ''] = value.split('T')
  return { date, time }
}

interface PickupDateTimeFieldProps {
  id: string
  /** `YYYY-MM-DDTHH:mm`, or an empty string. */
  value: string
  onChange: (value: string) => void
  invalid?: boolean
  describedBy?: string
  /** Reports a date or time text that is not valid, so the caller can refuse to submit the previous value. */
  onTextInvalidChange?: (invalid: boolean) => void
  /** Reports a time typed without a date: it is not part of `value` yet, but it is input. */
  onPendingTimeChange?: (pending: boolean) => void
  /** Accessible name of the time input; defaults to the pickup one. */
  timeLabel?: string
}

/**
 * Date (`TT.MM.JJJJ`) and 24-hour time of the promised pickup; unlike a native `datetime-local` the format does not
 * depend on the browser locale. The date label is the visible `<Label htmlFor={id}>` of the caller.
 */
export function PickupDateTimeField({ id, value, onChange, invalid, describedBy, onTextInvalidChange, onPendingTimeChange, timeLabel }: PickupDateTimeFieldProps) {
  const { t } = useTranslation('workshop')
  const { date, time } = splitDateTime(value)
  const [pendingTime, setPendingTime] = useState('')
  const shownTime = date ? time : pendingTime
  const [dateInvalid, setDateInvalid] = useState(false)
  const [timeInvalid, setTimeInvalid] = useState(false)
  const textInvalid = dateInvalid || timeInvalid

  useEffect(() => {
    onTextInvalidChange?.(textInvalid)
  }, [textInvalid, onTextInvalidChange])

  const timePending = !date && pendingTime !== ''
  useEffect(() => {
    onPendingTimeChange?.(timePending)
  }, [timePending, onPendingTimeChange])

  const changeDate = (nextDate: string) => {
    if (!nextDate) {
      setPendingTime(time)
      onChange('')
      return
    }
    onChange(`${nextDate}T${shownTime || DEFAULT_PICKUP_TIME}`)
  }
  const changeTime = (nextTime: string) => {
    if (date) onChange(`${date}T${nextTime || DEFAULT_PICKUP_TIME}`)
    else setPendingTime(nextTime)
  }

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-2">
      <DateField id={id} value={date} onChange={changeDate} aria-invalid={invalid} aria-describedby={describedBy} onInvalidChange={setDateInvalid} />
      <TimeField
        aria-label={timeLabel ?? t('startService.pickup.timeLabel')}
        value={shownTime}
        onChange={changeTime}
        invalid={invalid}
        aria-describedby={describedBy}
        onInvalidChange={setTimeInvalid}
      />
    </div>
  )
}
