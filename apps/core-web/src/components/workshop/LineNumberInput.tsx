import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { formatNumber } from '@/lib/format'
import { LINE_ITEM_LIMITS } from './task-line-item-limits'
import { validateLineNumber, type LineNumberError, type LineNumberKind } from './line-number-input'

interface LineNumberInputProps {
  kind: LineNumberKind
  value: number | null
  ariaLabel: string
  className?: string
  /** Called with a valid value only (null clears an optional field). */
  onCommit: (value: number | null) => void
}

function initialText(value: number | null): string {
  return value == null ? '' : String(value).replace('.', ',')
}

/** A line number field: saves on blur or Enter, an invalid entry stays visible with an error at the field. */
export function LineNumberInput({ kind, value, ariaLabel, className, onCommit }: LineNumberInputProps) {
  const { t } = useTranslation('workshop')
  const errorId = useId()
  const [text, setText] = useState(() => initialText(value))
  const [error, setError] = useState<LineNumberError | null>(null)

  function commit() {
    const result = validateLineNumber(kind, text)
    if (!result.ok) {
      setError(result.error)
      return
    }
    setError(null)
    if (result.value !== value) onCommit(result.value)
  }

  return (
    <div className='flex flex-col items-end gap-0.5'>
      <Input
        aria-label={ariaLabel}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        value={text}
        inputMode='decimal'
        enterKeyHint='done'
        className={cn('h-7 text-right text-xs aria-[invalid=true]:border-destructive', className)}
        onChange={(event) => {
          setText(event.target.value)
          if (error && validateLineNumber(kind, event.target.value).ok) setError(null)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
        }}
        onBlur={commit}
      />
      {error && (
        <p id={errorId} role='alert' className='max-w-40 text-right text-xs text-destructive'>
          {error === 'tooLarge'
            ? t(`taskLineEditor.limit.${kind}`, { max: formatNumber(LINE_ITEM_LIMITS[kind], { maximumFractionDigits: 3 }) })
            : t(`taskLineEditor.error.${error}`)}
        </p>
      )}
    </div>
  )
}
