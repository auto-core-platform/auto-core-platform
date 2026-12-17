import * as React from 'react'
import { format, isValid, parse, parseISO } from 'date-fns'
import { deAT } from 'date-fns/locale/de-AT'
import { CalendarIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

const DISPLAY_FORMAT = 'dd.MM.yyyy'
const ISO_FORMAT = 'yyyy-MM-dd'
const MIN_YEAR = 1900
const MAX_YEAR = 2100

/** True when the user removed characters from the end or a single character anywhere (backspace/delete), so the text must not be re-formatted. */
function isDeletion(next: string, previous: string): boolean {
  if (next.length >= previous.length) return false
  if (previous.startsWith(next)) return true
  return next.length === previous.length - 1 && previous.split('').some((_, index) => previous.slice(0, index) + previous.slice(index + 1) === next)
}

function toDisplay(iso: string): string {
  const date = iso ? parseISO(iso) : null
  return date && isValid(date) ? format(date, DISPLAY_FORMAT) : ''
}

/** Parses a typed `TT.MM.JJJJ` date to ISO; `null` while the text is not a real calendar date. */
export function parseDisplayDate(text: string): string | null {
  const date = parse(text, DISPLAY_FORMAT, new Date())
  const year = date.getFullYear()
  const isPlausible = isValid(date) && year >= MIN_YEAR && year <= MAX_YEAR
  return isPlausible && format(date, DISPLAY_FORMAT) === text ? format(date, ISO_FORMAT) : null
}

/** Inserts the dots while digits are typed, so a numeric keypad without a "." key still works. */
export function autoDotDate(text: string): string {
  const digits = text.replace(/\D/g, '').slice(0, 8)
  const parts = [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4)].filter(Boolean)
  const dotted = parts.join('.')
  return digits.length === 2 || digits.length === 4 ? `${dotted}.` : dotted
}

function invalidAttr(draftInvalid: boolean, forced?: boolean): true | undefined {
  return draftInvalid || forced ? true : undefined
}

type DraftState = 'ok' | 'invalid' | 'outOfRange'

function draftState(draft: string, minDate?: string, maxDate?: string): DraftState {
  if (draft === '') return 'ok'
  const parsed = parseDisplayDate(draft)
  if (parsed === null) return 'invalid'
  return (minDate && parsed < minDate) || (maxDate && parsed > maxDate) ? 'outOfRange' : 'ok'
}

function parseDisabledDays(minDate?: string, maxDate?: string): Array<{ before: Date } | { after: Date }> | undefined {
  const min = minDate ? parseISO(minDate) : undefined
  const max = maxDate ? parseISO(maxDate) : undefined
  const days: Array<{ before: Date } | { after: Date }> = []
  if (min && isValid(min)) days.push({ before: min })
  if (max && isValid(max)) days.push({ after: max })
  return days.length > 0 ? days : undefined
}

interface DateFieldProps {
  /** ISO `yyyy-MM-dd`, or an empty string for no date. */
  value: string
  onChange: (iso: string) => void
  /** Optional minimum ISO `yyyy-MM-dd` date; earlier dates are disabled in the calendar and rejected on input. */
  minDate?: string
  /** Optional maximum ISO `yyyy-MM-dd` date; later dates are disabled in the calendar and rejected on input. */
  maxDate?: string
  id?: string
  className?: string
  disabled?: boolean
  required?: boolean
  'aria-label'?: string
  'aria-invalid'?: boolean
  'aria-describedby'?: string
  'data-testid'?: string
  /** Called when the text turns invalid or valid again, for a parent that has no form to guard the submit. */
  onInvalidChange?: (invalid: boolean) => void
}

/** Date input that always shows `TT.MM.JJJJ`, whatever the browser locale (native `type="date"` follows it). */
/** Marker of the text input of a {@link DateField}; forms with `noValidate` look for it on submit. */
const DATE_FIELD_ATTRIBUTE = 'data-date-field'

/**
 * Submit guard for forms with `noValidate`: when a date text in the form is not a real date (or out of range) it shows
 * the reason at that field and returns true, so the caller must not send anything. An invalid text is never dropped
 * silently (AUT-2574).
 */
export function reportInvalidDateField(form: HTMLFormElement | null | undefined): boolean {
  const fields = form?.querySelectorAll<HTMLInputElement>(`input[${DATE_FIELD_ATTRIBUTE}]`) ?? []
  const invalid = Array.from(fields).find((field) => !field.validity.valid)
  if (!invalid) return false
  invalid.focus()
  invalid.reportValidity()
  return true
}

/** Wraps a form submit handler: it prevents the default, and does not run while a date text in the form is invalid. */
export function guardDateSubmit(
  handler: (event: React.FormEvent<HTMLFormElement>) => void,
): (event: React.FormEvent<HTMLFormElement>) => void {
  return (event) => {
    event.preventDefault()
    if (!reportInvalidDateField(event.currentTarget)) handler(event)
  }
}

/**
 * Lets the browser block a form submit while the text is not a real date, so Submit never saves the previous date
 * unnoticed, and tells a parent without a form when the text turns invalid or valid again.
 */
function useDateTextValidity(
  inputRef: React.RefObject<HTMLInputElement | null>,
  state: DraftState,
  onInvalidChange: ((invalid: boolean) => void) | undefined,
) {
  const { t } = useTranslation('common')
  React.useEffect(() => {
    inputRef.current?.setCustomValidity(state === 'ok' ? '' : t(state === 'invalid' ? 'dateField.invalid' : 'dateField.outOfRange'))
  }, [inputRef, state, t])
  const isInvalid = state !== 'ok'
  React.useEffect(() => {
    onInvalidChange?.(isInvalid)
  }, [isInvalid, onInvalidChange])
}

/** Draft text after an edit: an ISO paste is shown as `TT.MM.JJJJ`, a deletion stays as typed, typing gets its dots. */
function nextDraftText(rawText: string, draft: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(rawText)) return toDisplay(rawText)
  return isDeletion(rawText, draft) ? rawText : autoDotDate(rawText)
}

interface DateFieldCalendarProps {
  value: string
  minDate?: string
  maxDate?: string
  disabled?: boolean
  ariaLabel?: string
  onPick: (iso: string) => void
}

/** Calendar button and popover of a {@link DateField}. */
function DateFieldCalendar({ value, minDate, maxDate, disabled, ariaLabel, onPick }: DateFieldCalendarProps) {
  const { t } = useTranslation('common')
  const [open, setOpen] = React.useState(false)
  const parsed = value ? parseISO(value) : undefined
  const selected = parsed && isValid(parsed) ? parsed : undefined
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="icon"
          disabled={disabled}
          aria-label={ariaLabel ? `${t('dateField.openCalendar')}: ${ariaLabel}` : t('dateField.openCalendar')}
          className="shrink-0 max-sm:absolute max-sm:right-0 max-sm:top-0 max-sm:h-full max-sm:min-h-11 max-sm:min-w-11 max-sm:rounded-l-none max-sm:border-0 max-sm:bg-transparent max-sm:shadow-none"
        >
          <CalendarIcon className="h-4 w-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="end">
        <Calendar
          mode="single"
          required
          locale={deAT}
          disabled={parseDisabledDays(minDate, maxDate)}
          selected={selected}
          defaultMonth={selected}
          onSelect={(date) => {
            onPick(format(date, ISO_FORMAT))
            setOpen(false)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

export function DateField({
  value,
  onChange,
  minDate,
  maxDate,
  id,
  className,
  disabled,
  required,
  'aria-label': ariaLabel,
  'aria-invalid': ariaInvalid,
  'aria-describedby': ariaDescribedBy,
  'data-testid': testId,
  onInvalidChange,
}: DateFieldProps) {
  const { t } = useTranslation('common')
  const [draft, setDraft] = React.useState(() => toDisplay(value))

  React.useEffect(() => {
    setDraft((current) => (parseDisplayDate(current) === value ? current : toDisplay(value)))
  }, [value])

  const inputRef = React.useRef<HTMLInputElement>(null)
  const state = draftState(draft, minDate, maxDate)
  const isInvalid = state !== 'ok'

  useDateTextValidity(inputRef, state, onInvalidChange)

  const handleChange = (rawText: string) => {
    const text = nextDraftText(rawText, draft)
    setDraft(text)
    const iso = text === '' ? '' : parseDisplayDate(text)
    if (iso !== null) onChange(iso)
  }

  return (
    // On a phone the calendar button sits inside the field, so the date text keeps the whole width of a half-width filter.
    <div className="relative flex w-full min-w-[10.5rem] items-center gap-1">
      <Input
        ref={inputRef}
        {...{ [DATE_FIELD_ATTRIBUTE]: '' }}
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        placeholder={t('dateField.placeholder')}
        maxLength={10}
        aria-invalid={invalidAttr(isInvalid, ariaInvalid)}
        aria-describedby={ariaDescribedBy}
        required={required}
        value={draft}
        disabled={disabled}
        aria-label={ariaLabel}
        data-testid={testId}
        className={cn(
          'w-full min-w-0 flex-1 max-sm:min-h-11 max-sm:pr-12 aria-invalid:border-destructive aria-invalid:focus-visible:ring-destructive',
          className,
        )}
        onChange={(event) => handleChange(event.target.value)}
        // Inside a form, or with a parent that guards the text itself, an invalid text stays (red, and the submit is blocked); reverting it here would let a click on Submit save the old date unnoticed.
        onBlur={(event) => {
          if (!event.currentTarget.form && !onInvalidChange) setDraft(toDisplay(value))
        }}
      />
      <DateFieldCalendar
        value={value}
        minDate={minDate}
        maxDate={maxDate}
        disabled={disabled}
        ariaLabel={ariaLabel}
        onPick={(iso) => {
          setDraft(toDisplay(iso))
          onChange(iso)
        }}
      />
    </div>
  )
}
