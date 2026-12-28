import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { LINE_FIELD } from '@/components/document/document-line-layout'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { useReportInvalidLineField } from '@/features/workshop/invalid-line-fields'
import { leaveField } from '@/lib/focus-rescue'
import { formatNumber } from '@/lib/format'
import { LINE_ITEM_LIMITS } from './task-line-item-limits'
import { formatLineNumberText, formatLineNumberTwoDecimals, validateLineNumber, type LineNumberError, type LineNumberKind } from './line-number-input'

interface LineNumberInputProps {
  kind: LineNumberKind
  value: number | null
  ariaLabel: string
  className?: string
  /** Called with a valid value only (null clears an optional field). */
  onCommit: (value: number | null) => void
  /** A reason from the server for the saved value, shown like a field error. */
  serverError?: string | null
  /** The value the server refused; it stays in the field next to the reason. */
  refusedValue?: number | null
  /** The saved value was typed again after a refusal: the refusal is dropped. */
  onRevert?: () => void
  /** "0,50" for a quantity in hours; price and hours always have two. */
  twoDecimals?: boolean
}

function initialText(kind: LineNumberKind, value: number | null, twoDecimals = kind !== 'qty'): string {
  if (value == null) return ''
  return twoDecimals ? formatLineNumberTwoDecimals(value) : formatLineNumberText(value)
}

/** The field text: the saved value, or the refused value while its error stands, and back to the saved value when the refusal is dropped. */
function useFieldText(kind: LineNumberKind, value: number | null, refusedValue: number | null | undefined, twoDecimals: boolean | undefined) {
  const [text, setText] = useState(() => initialText(kind, refusedValue === undefined ? value : refusedValue, twoDecimals))
  const hadRefusal = useRef(refusedValue !== undefined)
  useEffect(() => {
    if (refusedValue !== undefined) setText(initialText(kind, refusedValue, twoDecimals))
    else if (hadRefusal.current) setText(initialText(kind, value, twoDecimals))
    hadRefusal.current = refusedValue !== undefined
  }, [kind, refusedValue, twoDecimals, value])
  return [text, setText] as const
}

/** The columns fit usual amounts; a longer one gets the padding of the field, then smaller digits, so none is cut off. */
function longTextClass(text: string): string | undefined {
  if (text.length > 8) return 'px-0.5 text-xs tracking-tighter md:text-xs pointer-coarse:text-xs line-table:px-0.5'
  return text.length === 8 ? 'px-1.5' : undefined
}

/** The translated reason of an invalid entry; a value above the column size names the limit. */
function entryErrorText(kind: LineNumberKind, error: LineNumberError | null, t: TFunction<'workshop'>): string | null {
  if (!error) return null
  if (error !== 'tooLarge') return t(`taskLineEditor.error.${error}`)
  return t(`taskLineEditor.limit.${kind}`, { max: formatNumber(LINE_ITEM_LIMITS[kind], { maximumFractionDigits: 3 }) })
}

/** A line number field: saves on blur or Enter, an invalid entry stays visible with an error at the field. */
export function LineNumberInput({ kind, value, ariaLabel, className, onCommit, serverError, refusedValue, onRevert, twoDecimals }: LineNumberInputProps) {
  const { t } = useTranslation('workshop')
  const errorId = useId()
  const inputId = useId()
  const [text, setText] = useFieldText(kind, value, refusedValue, twoDecimals)
  const [error, setError] = useState<LineNumberError | null>(null)

  function commit() {
    const result = validateLineNumber(kind, text)
    if (!result.ok) {
      setError(result.error)
      return
    }
    setError(null)
    if (result.value !== value) onCommit(result.value)
    else if (serverError) onRevert?.()
  }

  const message = entryErrorText(kind, error, t) ?? serverError ?? null
  useReportInvalidLineField(inputId, Boolean(message))

  return (
    <div className='flex flex-col gap-0.5 line-table:items-end'>
      <Input
        id={inputId}
        aria-label={ariaLabel}
        aria-invalid={message ? true : undefined}
        aria-describedby={message ? errorId : undefined}
        value={text}
        inputMode='decimal'
        enterKeyHint='done'
        className={cn(LINE_FIELD, 'aria-[invalid=true]:border-destructive line-table:text-right', longTextClass(text), className)}
        onChange={(event) => {
          setText(event.target.value)
          if (error && validateLineNumber(kind, event.target.value).ok) setError(null)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') leaveField(event.currentTarget)
        }}
        onBlur={commit}
      />
      {message && (
        <p id={errorId} role='alert' className='max-w-40 text-right text-xs text-destructive'>
          {message}
        </p>
      )}
    </div>
  )
}
