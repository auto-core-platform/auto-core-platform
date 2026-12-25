import * as React from 'react'
import { useTranslation } from 'react-i18next'

import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/

/** True for a 24-hour `HH:mm` time. */
export function isValidTime(text: string): boolean {
  return TIME_PATTERN.test(text)
}

/** Inserts the colon while digits are typed, so a numeric keypad without a ":" key still works. */
export function autoColonTime(text: string): string {
  const withColon = /^(\d{1,2}):(\d{0,2})/.exec(text)
  if (withColon) return `${withColon[1].padStart(2, '0')}:${withColon[2]}`
  const digits = text.replace(/\D/g, '').slice(0, 4)
  return digits.length > 2 || (digits.length === 2 && text.includes(':')) ? `${digits.slice(0, 2)}:${digits.slice(2)}` : digits
}

interface TimeFieldProps {
  /** `HH:mm` (24-hour), or an empty string for no time. */
  value: string
  onChange: (time: string) => void
  id?: string
  className?: string
  disabled?: boolean
  required?: boolean
  /** Marks the field invalid for a reason the parent shows (for example a clash with another field). */
  invalid?: boolean
  'aria-describedby'?: string
  'aria-label'?: string
  /** Called when the text turns invalid or valid again, for a parent that has no form to guard the submit. */
  onInvalidChange?: (invalid: boolean) => void
}

/** 24-hour time input that always shows `HH:mm`, whatever the browser locale (native `type="time"` follows it, e.g. "07:30 AM"). */
export function TimeField({
  value,
  onChange,
  id,
  className,
  disabled,
  required,
  invalid,
  'aria-describedby': describedBy,
  'aria-label': ariaLabel,
  onInvalidChange,
}: TimeFieldProps) {
  const { t } = useTranslation('common')
  const [draft, setDraft] = React.useState(value)
  const [shownValue, setShownValue] = React.useState(value)

  // Not in an effect: its first run could come after the first typed text and put the old time back.
  if (value !== shownValue) {
    setShownValue(value)
    setDraft(value)
  }

  const draftInvalid = draft !== '' && !isValidTime(draft)
  React.useEffect(() => {
    onInvalidChange?.(draftInvalid)
  }, [draftInvalid, onInvalidChange])

  const handleChange = (rawText: string) => {
    const text = autoColonTime(rawText)
    setDraft(text)
    if (text === '') onChange('')
    else if (isValidTime(text)) onChange(text)
  }

  return (
    <Input
      id={id}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      placeholder={t('timeField.placeholder')}
      maxLength={5}
      pattern="([01][0-9]|2[0-3]):[0-5][0-9]"
      value={draft}
      disabled={disabled}
      required={required}
      aria-label={ariaLabel}
      aria-describedby={describedBy}
      aria-invalid={invalid || draftInvalid ? true : undefined}
      className={cn('max-sm:min-h-11 aria-invalid:border-destructive aria-invalid:focus-visible:ring-destructive', className)}
      onChange={(event) => handleChange(event.target.value)}
      // Inside a form, or with a parent that guards the text itself, an invalid text stays (red, and the submit is blocked); reverting it here would let a click on Submit save the old time unnoticed.
      onBlur={(event) => {
        if (!event.currentTarget.form && !onInvalidChange) setDraft(value)
      }}
    />
  )
}
