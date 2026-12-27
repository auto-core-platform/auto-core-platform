import * as React from 'react'
import { useTranslation } from 'react-i18next'

import { Input } from '@/components/ui/input'
import { formatLineDecimal, parseLineDecimal, type LineDecimalKind } from '@/lib/line-decimal'

type LineDecimalValue = number | string | null | undefined

interface LineDecimalInputProps extends Omit<React.ComponentProps<typeof Input>, 'value' | 'onChange' | 'type'> {
  id: string
  kind: LineDecimalKind
  /** NaN while the typed text cannot be read; '' or null for an empty optional field. */
  value: LineDecimalValue
  onValueChange: (value: number | '') => void
  /** An empty field means "no value" instead of an error. */
  optional?: boolean
  /** Line rule broken by a readable value, e.g. a quantity of 0. */
  error?: string | null
}

function fieldText(kind: LineDecimalKind, value: LineDecimalValue): string {
  return value === '' || value == null ? '' : formatLineDecimal(kind, Number(value))
}

/**
 * The typed text, never rewritten while typing; it is reformatted on blur and when the value
 * changes from outside (load, part pick, undo).
 */
function useDecimalText(kind: LineDecimalKind, value: LineDecimalValue) {
  const [state, setState] = React.useState(() => ({ text: fieldText(kind, value), value }))
  if (!Object.is(state.value, value)) setState({ text: fieldText(kind, value), value })
  return [state.text, setState] as const
}

/**
 * Quantity or money field of a document line (AUT-3320): a text field, so "1.200" reaches the
 * parser as typed. Unreadable text is reported at the field and handed on as NaN, which the
 * line validation refuses to save.
 */
export const LineDecimalInput = React.forwardRef<HTMLInputElement, LineDecimalInputProps>(function LineDecimalInput(
  { id, kind, value, onValueChange, optional = false, error, onBlur, onFocus, ...props },
  ref,
) {
  const { t } = useTranslation('sales')
  const [text, setState] = useDecimalText(kind, value)
  const isEmptyOptional = optional && text.trim() === ''
  const textError = isEmptyOptional ? null : parseLineDecimal(kind, text).error
  const message = textError ? t(`lineNumber.${textError}`) : error
  // A click would drop the selection made on focus, and typing would append to the old value.
  const keepSelectionRef = React.useRef(false)

  return (
    <>
      <Input
        {...props}
        ref={ref}
        id={id}
        type="text"
        inputMode="decimal"
        value={text}
        aria-invalid={Boolean(message) || props['aria-invalid'] || undefined}
        aria-describedby={message ? `${id}-error` : undefined}
        onFocus={(event) => {
          event.target.select()
          keepSelectionRef.current = true
          onFocus?.(event)
        }}
        onMouseUp={(event) => {
          if (keepSelectionRef.current) event.preventDefault()
          keepSelectionRef.current = false
        }}
        onChange={(event) => {
          const typed = event.target.value
          const next = optional && typed.trim() === '' ? '' : parseLineDecimal(kind, typed).value
          setState({ text: typed, value: next })
          onValueChange(next)
        }}
        onBlur={(event) => {
          keepSelectionRef.current = false
          if (!textError && !isEmptyOptional) setState({ text: formatLineDecimal(kind, Number(value)), value })
          onBlur?.(event)
        }}
      />
      {message && (
        <p id={`${id}-error`} role="alert" className="mt-1 text-xs text-destructive">
          {message}
        </p>
      )}
    </>
  )
})
