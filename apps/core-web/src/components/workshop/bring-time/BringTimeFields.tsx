import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Checkbox } from '@/components/ui/checkbox'
import { DateField } from '@/components/ui/date-field'
import { Label } from '@/components/ui/label'
import { TimeField } from '@/components/ui/time-field'
import type { BringFields } from '@/features/workshop/bring-time/bring-fields'
import { fromLocal, splitLocal } from '@/lib/site-local-time'

type Props = {
  value: BringFields
  onChange: (value: BringFields) => void
  /** Start of the work (ISO): a time typed without a date is on that day. */
  startAt: string
  timezone: string
  /** A running order is not booked anew, so there is no time to choose. */
  hidden?: boolean
  /** For a form that must not send while the typed date or time cannot be read. */
  onInvalidChange?: (invalid: boolean) => void
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <Label className="flex min-h-11 cursor-pointer items-center gap-2">
      <Checkbox checked={checked} onCheckedChange={(next) => onChange(next === true)} />
      {label}
    </Label>
  )
}

/** "Auto bringen um" with its two marks; a waiting customer has no own time. */
export function BringTimeFields({ value, onChange, startAt, timezone, hidden, onInvalidChange }: Props) {
  const { t } = useTranslation('workshop')
  const id = React.useId()
  const [date, time] = splitLocal(value.bringAt, timezone)
  const [startDate] = splitLocal(startAt, timezone)
  // A date chosen before the time has no instant yet, so it is kept here until a time is typed.
  const [pickedDate, setPickedDate] = React.useState('')
  const day = date || pickedDate || startDate
  const [dateInvalid, setDateInvalid] = React.useState(false)
  const [timeInvalid, setTimeInvalid] = React.useState(false)
  // A waiting customer has no fields, so nothing typed there can block.
  const invalid = !value.customerWaits && (dateInvalid || timeInvalid)
  React.useEffect(() => {
    onInvalidChange?.(invalid)
  }, [invalid, onInvalidChange])
  const set = (nextDate: string, nextTime: string) =>
    onChange({ ...value, bringAt: nextDate && nextTime ? fromLocal(nextDate, nextTime, timezone) : '' })
  if (hidden) return null
  return (
    <div className="space-y-2" data-testid="bring-time-fields">
      {!value.customerWaits && (
        <>
          <Label htmlFor={id}>{t('bringTime.label')}</Label>
          <div className="flex items-center gap-2">
            <DateField
              id={id}
              aria-label={t('bringTime.date')}
              value={day}
              onInvalidChange={onInvalidChange && setDateInvalid}
              onChange={(next) => {
                setPickedDate(next)
                set(next, time)
              }}
            />
            <TimeField
              aria-label={t('bringTime.time')}
              className="w-24 shrink-0"
              value={time}
              onInvalidChange={onInvalidChange && setTimeInvalid}
              onChange={(next) => {
                setPickedDate(day)
                set(day, next)
              }}
            />
          </div>
          <p className="text-xs text-muted-foreground">{t('bringTime.emptyHint')}</p>
        </>
      )}
      <div className="flex flex-wrap gap-x-4">
        <Check label={t('bringTime.waits')} checked={value.customerWaits} onChange={(customerWaits) => onChange({ ...value, customerWaits })} />
        {!value.customerWaits && (
          <Check label={t('bringTime.keyDrop')} checked={value.keyDrop} onChange={(keyDrop) => onChange({ ...value, keyDrop })} />
        )}
      </div>
    </div>
  )
}
